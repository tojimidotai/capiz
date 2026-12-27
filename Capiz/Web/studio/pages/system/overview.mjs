// Capiz › System › Overview (DESIGN §6.12). Reads (all Tier A in the read-only test):
//   GET /api/status?profile=<agent>   (shared read in index.mjs; polled every 10 s while this tab is visible)
//   GET /api/system/stats             (machine-wide: no profile; every 20 s while visible)
//   native gateway.status             (control socket; still answers when the listener is down: state + uptime)
// Refreshes on platforms.changed (debounced) and sessions.changed (active chats), and after a reconnect or restart.
// No Start/Stop buttons: Hermes keeps running when Capiz quits (by design).

import { isAbort } from '../../api.mjs';
import { gatewayState, uptimeSeconds, platformRows, healthRows, machineView, platformName, numOrNull } from './model.mjs';

const POLL_MS = 10_000;
const STATS_MS = 20_000;

export async function mountOverview(root, env) {
  const { kit, t, fmt, api } = env;
  const h = kit.h;
  const state = {
    loaded: false,
    stats: null,
    statsError: null,
    statsAt: 0,
    native: null,
    errors: [],
    visible: false,
    at: 0,
  };
  let timer = 0;
  let debounce = 0;
  let lastMarkup = null;
  let resolveReady;
  let ready = new Promise((resolve) => { resolveReady = resolve; });
  const markReady = () => resolveReady?.();

  const body = h('div', { class: 'hs-sys-overview' });
  root.append(body);
  body.append(kit.skeleton({ kind: 'group', count: 4 }));

  // ---------- reads ----------
  async function load({ quiet = false, force = false } = {}) {
    if (!quiet && !state.loaded) env.frame.setFreshness(null);
    else if (state.visible) env.frame.setFreshness('updating');
    const wantStats = force || !state.statsAt || Date.now() - state.statsAt > STATS_MS - 500;
    const [statusR, statsR, nativeR] = await Promise.allSettled([
      env.status.get({ force: true }),
      wantStats ? api.rest('/api/system/stats', { profile: null, timeoutMs: 10_000, signal: env.signal() }) : Promise.resolve(state.stats),
      env.nativeStatus(),
    ]);
    if ([statusR, statsR].some((r) => r.status === 'rejected' && isAbort(r.reason))) { markReady(); return; }
    if (statsR.status === 'fulfilled') { state.stats = statsR.value; state.statsError = null; if (wantStats) state.statsAt = Date.now(); }
    else state.statsError = statsR.reason;
    state.native = nativeR.status === 'fulfilled' ? nativeR.value : null;
    state.loaded = true;
    state.at = Date.now();
    render();
    if (state.visible) env.frame.setFreshness(env.status.peek()?.error ? null : new Date());
    env.setBadgeFrom(env.status.peek()?.value || null);
    markReady();
  }

  function schedule() {
    clearInterval(timer);
    if (!state.visible) return;
    timer = setInterval(() => {
      if (!state.visible || globalThis.document?.visibilityState === 'hidden') return;
      void load({ quiet: true }).catch(() => {});
    }, POLL_MS);
  }

  // ---------- rendering ----------
  const kv = (title, value, extra = {}) => kit.row({ kv: true, title, meta: value, ...extra });
  const tOr = (key, fallback) => { const text = t(key); return text === key ? fallback : text; };

  function stateText(key) {
    return t(`state_${key}`);
  }

  function heroRow(status, gs) {
    const uptime = gs.running ? uptimeSeconds({ native: state.native, stats: state.stats }) : null;
    const parts = [];
    if (uptime !== null) parts.push(t('upFor', { time: fmt.duration(uptime) }));
    if (status?.gateway_mode === 'multiplex') parts.push(t('modeShared', { count: (status.gateway_shared_with || status.profiles || []).length || 1 }));
    else if (status?.gateway_mode) parts.push(t('modeSingle'));
    const title = h('span', { class: 'hs-sys-hero-title' }, kit.statusDot({ tone: gs.tone, pulse: gs.pulse && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches }), h('span', { text: stateText(gs.key) }));
    return kit.row({ leading: 'server', title, subtitle: parts.join(' · ') || stateHint(gs.key) });
  }

  function stateHint(key) {
    return { stopped: t('hintStopped'), failed: t('hintFailed'), unreachable: t('hintUnreachable'), unknown: t('hintUnknown'), restarting: t('hintRestarting'), starting: t('hintRestarting') }[key] || '';
  }

  function hermesGroup(status, gs) {
    const rows = [heroRow(status, gs)];
    if (status) {
      const agents = status.gateway_shared_with?.length ? status.gateway_shared_with : (status.profiles || []);
      rows.push(kv(t('rowVersion'), String(status.version || env.lastNative()?.codeVersion || '–')));
      rows.push(kv(t('rowAgents'), fmt.list(agents) || '–'));
      // w4check: plural-aware ("1 active chat", not "1 active chats").
      rows.push(kv(t('rowActivity'), `${t('activeChats', { count: numOrNull(status.active_sessions) ?? 0 })} · ${t('runningReplies', { count: numOrNull(status.active_agents) ?? 0 })}`));
      const stale = numOrNull(status.gateway_heartbeat_stale_s);
      if (stale !== null) rows.push(kv(t('rowHeartbeat'), t('heartbeatStale', { time: fmt.duration(stale) })));
      const mem = status.memory || {};
      if (mem.last_boot_unclean || mem.last_boot_suspected_oom || mem.last_boot_watchdog_exit || mem.last_boot_memory_starved) {
        rows.push(kv(t('rowLastStop'), mem.last_boot_suspected_oom || mem.last_boot_memory_starved ? t('lastStopMemory') : t('lastStopUnclean')));
      }
    } else if (state.native) {
      if (state.native.codeVersion) rows.push(kv(t('rowVersion'), String(state.native.codeVersion)));
      if (Array.isArray(state.native.profiles) && state.native.profiles.length) rows.push(kv(t('rowAgents'), fmt.list(state.native.profiles)));
    }
    const folder = kit.button({ label: t('openLogsFolder'), size: 'small', icon: 'reveal', onClick: () => env.revealLogsFolder() });
    if (!status?.hermes_home) folder.setDisabled(true, t('logsFolderUnknown'));
    // recheck3-4: the logs folder is inside the Hermes home, which the read-only test never shows in Finder.
    else if (env.readOnly) folder.setDisabled(true, kit.readOnlyReason());
    const group = kit.insetGroup({ title: t('groupHermes'), rows, footer: '' });
    const reason = status?.gateway_exit_reason && !gs.running ? String(status.gateway_exit_reason).split('\n')[0].slice(0, 400) : '';
    if (reason) group.el.append(kit.infoCallout({ tone: gs.tone === 'danger' ? 'danger' : 'warn', title: t('rowExitReason'), text: reason }));
    else if (gs.key === 'stale') group.el.append(kit.infoCallout({ tone: 'warn', title: t('staleHeartbeatTitle'), text: t('staleHeartbeatText') }));
    group.el.append(h('div', { class: 'hs-sys-group-actions' }, folder.el));
    return group.el;
  }

  function meter(fraction, tone = 'neutral') {
    const value = Math.max(0, Math.min(1, Number(fraction) || 0));
    return h('span', { class: ['hs-sys-meter', `is-${tone}`], attrs: { role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(value * 100)) } },
      h('span', { class: 'hs-sys-meter-fill', style: { '--hs-sys-fill': String(value) } }));
  }

  function meterRow(title, fraction, text, tone) {
    return kv(title, h('span', { class: 'hs-sys-meter-row' }, meter(fraction, tone), h('span', { class: 'hs-sys-meter-text', text })));
  }

  function macGroup(status) {
    const m = machineView(state.stats, status);
    const rows = [];
    const facts = [m.macos ? t('macosVersion', { version: m.macos }) : t('macos'), m.appleSilicon ? t('appleSilicon') : (m.arch || ''), m.cores ? t('cores', { count: m.cores }) : ''].filter(Boolean);
    rows.push(kit.row({ leading: 'cpu', title: facts.join(' · ') || t('macos') }));
    if (!state.stats && state.statsError) {
      rows.push(kit.row({ title: t('statsUnavailable'), subtitle: kit.errorTitle(state.statsError) }));
    } else if (m.detailed) {
      const cpu = m.cpu ?? 0;
      rows.push(meterRow(t('rowCpu'), cpu / 100, fmt.pct(cpu / 100), cpu >= 90 ? 'warn' : 'neutral'));
      const memText = m.hermesRss !== null ? t('memoryValue', { pct: fmt.pct((m.memoryPercent ?? 0) / 100), hermes: fmt.bytes(m.hermesRss) }) : fmt.pct((m.memoryPercent ?? 0) / 100);
      rows.push(meterRow(t('rowMemory'), (m.memoryPercent ?? 0) / 100, memText, m.memoryTone === 'ok' ? 'neutral' : m.memoryTone));
      rows.push(meterRow(t('rowDisk'), (m.diskPercent ?? 0) / 100, t('diskValue', { pct: fmt.pct((m.diskPercent ?? 0) / 100), free: fmt.bytes(m.diskFree ?? 0) }), m.diskTone === 'ok' ? 'neutral' : m.diskTone));
    } else {
      rows.push(kit.row({ title: t('statsBasic'), subtitle: t('statsBasicHint') }));
      if (m.diskPercent !== null) rows.push(meterRow(t('rowDisk'), m.diskPercent / 100, t('diskValue', { pct: fmt.pct(m.diskPercent / 100), free: fmt.bytes(m.diskFree ?? 0) }), m.diskTone === 'ok' ? 'neutral' : m.diskTone));
    }
    if (m.memoryTone === 'warn' || m.memoryTone === 'danger') rows.push(kit.row({ leading: 'warning', title: m.memoryTone === 'danger' ? t('memoryCritical') : t('memoryElevated') }));
    if (m.diskTone === 'warn' || m.diskTone === 'danger') rows.push(kit.row({ leading: 'warning', title: m.diskTone === 'danger' ? t('diskCritical') : t('diskElevated') }));
    return kit.insetGroup({ title: t('groupMac'), rows }).el;
  }

  function healthGroup(status) {
    const rows = healthRows(status).map((row) => {
      let label = t(`health_${row.tone}`);
      if (row.id === 'platforms' && status?.gateway_running === false) return kv(tOr('component_platforms', row.id), kit.statusDot({ tone: 'neutral', label: t('platformsOffline') }));
      if (row.id === 'platforms' && row.configured !== null) label = row.configured ? t('platformsValue', { connected: fmt.num(row.connected ?? 0), configured: fmt.num(row.configured) }) : t('platformsNone');
      else if (row.id === 'dashboard' && row.errors) label = t('dashboardErrors', { count: row.errors });
      else if (row.id === 'storage' && row.reason === 'corrupt') label = t('storageCorrupt');
      return kv(tOr(`component_${row.id}`, row.id), kit.statusDot({ tone: row.tone, label }));
    });
    const fts = status?.fts_rebuild;
    if (fts && fts.pending) rows.push(kv(t('rowSearchIndex'), t('searchIndexValue', { pct: fmt.pct((Number(fts.percent) || 0) / 100) })));
    const overall = String(status?.overall || '');
    const footer = overall && overall !== 'ok' ? t('healthFooterIssue') : '';
    return kit.insetGroup({ title: t('groupHealth'), rows: rows.length ? rows : [kit.row({ title: t('healthUnknown') })], footer }).el;
  }

  function platformsGroup(status, gs) {
    // Hermes' own word on whether its chat apps run (a restart in progress still lists them until they stop).
    const up = status?.gateway_running === true;
    const list = up ? platformRows(status) : [];
    const rows = list.map((row) => {
      const label = tOr(`platform_${row.state}`, row.state.replace(/_/g, ' '));
      const subtitle = row.errorMessage ? row.errorMessage.split('\n')[0].slice(0, 200) : (row.state === 'retrying' && row.since ? t('retryingSince', { time: fmt.relTime(row.since) }) : '');
      return kit.row({
        leading: row.id === 'api_server' ? 'server' : 'message',
        title: platformName(row.id),
        subtitle,
        accessory: kit.statusDot({ tone: row.tone, pulse: false, label }),
      });
    });
    const empty = !status
      ? kit.row({ leading: 'message', title: t('chatAppsUnknown'), subtitle: t('chatAppsUnknownHint') })
      : up
        ? kit.row({ leading: 'message', title: t('noChatApps'), subtitle: t('noChatAppsHint') })
        : kit.row({ leading: 'message', title: t('chatAppsOffline'), subtitle: t('chatAppsOfflineHint') });
    const group = kit.insetGroup({ title: t('groupChatApps'), count: list.length || null, rows: rows.length ? rows : [empty] });
    const open = kit.button({ label: t('openConnections'), kind: 'plain', size: 'small', icon: 'chevron-right', onClick: () => env.ctx.router.go('connections', { tab: 'messaging' }) });
    group.el.append(h('div', { class: 'hs-sys-group-actions' }, open.el));
    return group.el;
  }

  function updatesGroup(status) {
    const version = String(status?.version || state.native?.codeVersion || '').trim();
    const released = status?.release_date ? fmt.dateTime(`${status.release_date}T12:00:00`, { style: 'date' }) : '';
    const rows = [kit.row({ leading: 'download', title: version ? t('updatesVersion', { version }) : t('updatesTitle'), subtitle: t('updatesText') })];
    if (released) rows.push(kv(t('rowReleased'), released));
    return kit.insetGroup({ title: t('groupUpdates'), rows }).el;
  }

  function render() {
    const entry = env.status.peek();
    const status = entry?.value || null;
    const gs = gatewayState(status, state.native, { restarting: env.isRestarting() });
    const nodes = [];
    if (entry?.error && !status) {
      // The listener isn't answering: the native control socket may still know the state.
      nodes.push(kit.infoCallout({ tone: gs.tone === 'danger' ? 'danger' : 'warn', title: stateText(gs.key), text: stateHint(gs.key) || kit.errorTitle(entry.error), action: { label: env.c('retry'), icon: 'refresh', onClick: () => { void load({ force: true }); } } }));
    } else if (entry?.stale && entry?.error) {
      nodes.push(kit.infoCallout({ tone: 'warn', title: t('staleTitle'), text: t('staleText', { time: fmt.relTime(entry.at) }) }));
    }
    const left = h('div', { class: 'hs-sys-col' }, hermesGroup(status, gs), healthGroup(status));
    const right = h('div', { class: 'hs-sys-col' }, macGroup(status), platformsGroup(status, gs), updatesGroup(status));
    nodes.push(h('div', { class: 'hs-sys-columns' }, left, right));
    // rev a11y-perf-1: the 10 s poll rebuilds the body; nothing changes when the markup is the same, and a control
    // that had keyboard focus gets it back in the new markup (it never falls to <body>).
    const holder = h('div', {}, ...nodes);
    if (holder.innerHTML !== lastMarkup) {
      lastMarkup = holder.innerHTML;
      kit.keepFocus(body, () => body.replaceChildren(...holder.childNodes));
    }
    body.classList.toggle('is-dimmed', env.offline());
  }

  // ---------- events ----------
  env.ctx.events.on('platforms.changed', () => {
    if (!state.visible) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => { if (state.visible) void load({ quiet: true }).catch(() => {}); }, 1500);
  });
  env.ctx.events.on('sessions.changed', () => {
    if (!state.visible) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => { if (state.visible) void load({ quiet: true }).catch(() => {}); }, 5000);
  });

  return {
    async show() {
      state.visible = true;
      if (state.loaded) render();
      schedule();
      await load({ quiet: state.loaded, force: !state.loaded }).catch(() => {});
    },
    hide() {
      state.visible = false;
      clearInterval(timer);
      clearTimeout(debounce);
    },
    async refresh() { await load({ quiet: true, force: true }); },
    onScope() { if (state.visible) render(); },
    onRestartState() { if (state.loaded) render(); },
    get at() { return state.at; },
    get ready() { return ready; },
    debugState() {
      const status = env.status.peek()?.value || null;
      const gs = gatewayState(status, state.native, { restarting: env.isRestarting() });
      return {
        tab: 'overview',
        loaded: state.loaded,
        counts: { platforms: platformRows(status).length, health: healthRows(status).length },
        state: gs.key,
        native: state.native ? { state: state.native.state, pid: state.native.pid ?? null, startTime: state.native.startTime ?? null } : null,
        uptime: gs.running ? uptimeSeconds({ native: state.native, stats: state.stats }) : null,
        stats: state.stats ? { psutil: state.stats.psutil !== false, cpu: state.stats.cpu_percent ?? null } : null,
        errors: [env.status.peek()?.error?.kind, state.statsError?.kind].filter(Boolean),
        readOnlySkipped: [],
      };
    },
    unmount() {
      clearInterval(timer);
      clearTimeout(debounce);
      ready = Promise.resolve();
      root.replaceChildren();
    },
  };
}
