// Capiz: Connections › Messaging (DESIGN §6.2, connections.md §4). The agent's chat apps as cards, a
// filter, the restart banner, "Add a chat app" and "Restart Hermes…" (behind the confirm sheet, refused while chats
// run unless "Restart anyway"; product decision; POST /api/gateway/restart, then the wait from lib/gateway-restart.mjs).
//
// Reads: GET /api/messaging/platforms?profile= (Tier B1 in the read-only test: it may refresh the plugin catalog from
// hermes-assets.nousresearch.com), GET …/signature?profile= every 5 s while visible (Tier A, stat only), and
// platforms.changed (about once a minute; debounced 2 s, then the signature decides). GET /api/status for the
// restart sheet. Writes go through platform-sheet.mjs and the install/restart actions here.
//
// Pure helpers (platformStatus, groupCounts, restartCount, chatAppNames) are node-tested.

import { openPlatformSheet, openTelegramSetup, commandBox, isMirrored, missingFields } from './platform-sheet.mjs';
import { PLATFORM_NAMES } from '../system/model.mjs';

export const CATALOG_HOST = 'hermes-assets.nousresearch.com';
export const SIGNATURE_POLL_MS = 5000;
export const CHANGED_DEBOUNCE_MS = 2000;
export const GROUPS = Object.freeze(['all', 'connected', 'attention', 'off']);

// ---------------------------------------------------------------------------------------------------------------
// Pure

/** A card's pill: { key, tone, pulse, group } (group: connected | attention | off). */
export function platformStatus(card, { profile = 'default', launch = 'default' } = {}) {
  const state = String(card?.state || '');
  if (card?.disabled_by_relay) return { key: 'teamGateway', tone: 'accent', pulse: false, group: 'connected' };
  if (state === 'connected' || state === 'shared') {
    if (isMirrored(card, profile, launch) || state === 'shared') return { key: 'shared', tone: 'ok', pulse: false, group: 'connected' };
    return { key: card?.relay_fronted ? 'teamGateway' : 'connected', tone: card?.relay_fronted ? 'accent' : 'ok', pulse: false, group: 'connected' };
  }
  switch (state) {
    case 'connecting': return { key: 'connecting', tone: 'accent', pulse: true, group: 'connected' };
    case 'pending_restart': return { key: 'restart', tone: 'warn', pulse: false, group: 'attention' };
    case 'not_configured': return { key: 'setup', tone: 'warn', pulse: false, group: 'attention' };
    case 'startup_failed': case 'fatal': return { key: 'startFailed', tone: 'danger', pulse: false, group: 'attention' };
    case 'retrying': return { key: 'retrying', tone: 'warn', pulse: true, group: 'attention' };
    case 'gateway_stopped': return { key: 'stopped', tone: 'neutral', pulse: false, group: 'attention' };
    case 'disabled': return { key: 'off', tone: 'neutral', pulse: false, group: 'off' };
    case 'paused': return { key: 'paused', tone: 'warn', pulse: false, group: 'attention' };
    default:
      if (card?.enabled === false) return { key: 'off', tone: 'neutral', pulse: false, group: 'off' };
      return { key: 'unknown', tone: card?.error_message ? 'warn' : 'neutral', pulse: false, group: 'attention', raw: state };
  }
}

/** Counts per filter group (all, connected, attention, off). */
export function groupCounts(cards, opts) {
  const counts = { all: 0, connected: 0, attention: 0, off: 0 };
  for (const card of Array.isArray(cards) ? cards : []) {
    counts.all += 1;
    counts[platformStatus(card, opts).group] += 1;
  }
  return counts;
}

/** How many cards wait for a Hermes restart. */
export function restartCount(cards) {
  return (Array.isArray(cards) ? cards : []).filter((card) => card?.state === 'pending_restart').length;
}

/**
 * Chat-app ids for the restart sheet: from /api/status.gateway_platforms when Hermes lists them (minus apps that are
 * off or not set up, like System's sheet), else the connected cards.
 */
export function chatAppIds(status, cards = []) {
  const platforms = status && status.gateway_platforms && typeof status.gateway_platforms === 'object' ? status.gateway_platforms : {};
  const fromStatus = Object.entries(platforms)
    .filter(([, entry]) => !['disabled', 'not_configured'].includes(String(entry?.state || '').toLowerCase()))
    .map(([id]) => id);
  if (Object.keys(platforms).length) return fromStatus;
  return (Array.isArray(cards) ? cards : []).filter((card) => card?.state === 'connected').map((card) => card.id);
}

// The restart sheets of Connections and System name chat apps from one table (System's PLATFORM_NAMES), so both list
// the same names ("API server", "Webhook"); catalog card names only fill in ids the table lacks.
const chatAppLabel = (id, names) => PLATFORM_NAMES[String(id).toLowerCase()] || names.get(id) || String(id).replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Chat-app names for the restart sheet: from /api/status.gateway_platforms when Hermes lists them, else connected cards. */
export function chatAppNames(status, cards, names = new Map()) {
  return [...new Set(chatAppIds(status, cards).map((id) => chatAppLabel(id, names)))];
}

// ---------------------------------------------------------------------------------------------------------------
// Restart (shared with the Telegram sheet through ctx.host)

const busyOf = (status) => (Number(status?.active_agents) > 0 ? Number(status.active_agents) : (status?.gateway_busy ? 1 : 0));

/**
 * What a restart would touch: { agents, chatApps, busy, bootId, ok }. /api/status?profile= lists only that agent's chat
 * apps, but a restart stops every served agent's (one shared Hermes process), so the other agents' status is read too
 * (Tier A; never in the read-only test, where the restart is off) and their apps are named "<app> (<agent>)"; the
 * shared API server is listed once. Same list as System's restart sheet (w4check hook 1).
 */
export async function restartInfo(ctx, { cards = [], names = new Map() } = {}) {
  const scope = ctx.scope.get();
  let status = null;
  try { status = await ctx.api.rest('/api/status', { profile: scope, timeoutMs: 8000 }); } catch { status = null; }
  const agents = Array.isArray(status?.profiles) && status.profiles.length ? status.profiles.map(String) : ctx.api.profiles();
  let busy = busyOf(status);
  const ownIds = chatAppIds(status, cards);
  const chatApps = [...new Set(ownIds.map((id) => chatAppLabel(id, names)))];
  if (status && !ctx.readOnly) {
    const others = await Promise.all(agents.filter((name) => name && name !== scope).map(async (name) => {
      try { return { name, status: await ctx.api.rest('/api/status', { profile: name, timeoutMs: 6000 }) }; } catch { return { name, status: null }; }
    }));
    for (const other of others) {
      if (!other.status) continue;
      busy = Math.max(busy, busyOf(other.status));
      for (const id of chatAppIds(other.status)) {
        if (id === 'api_server' && ownIds.includes('api_server')) continue; // one API server for the whole gateway
        const app = chatAppLabel(id, names);
        chatApps.push(typeof ctx.t === 'function' ? ctx.t('restartChatAppOf', { app, agent: other.name }) : `${app} (${other.name})`);
      }
    }
  }
  return {
    ok: Boolean(status),
    agents,
    chatApps,
    busy,
    // rev-live-3: the running gateway's boot id comes from the unscoped /api/status the wait polls, never from
    // ?profile=<agent> (1.0.7: a per-home sentinel; a multiplexed sibling's is absent or stale).
    bootId: status && !ctx.readOnly ? await gatewayBootId() : '',
  };
}

/** The running gateway's boot id from the listener's unscoped /api/status ('' when Hermes doesn't answer). */
export async function gatewayBootId() {
  try {
    const [{ readGatewayBootId }, { studioListener }] = await Promise.all([
      import('../../../lib/gateway-restart.mjs'),
      import('../../../lib/gateway-native.mjs'),
    ]);
    return await readGatewayBootId({ baseUrl: studioListener() });
  } catch {
    return '';
  }
}

/**
 * The restart confirm (DESIGN §6.2): lists agents, chat apps, routines, the API server link and Capiz; while chats run the
 * button is "Restart anyway". Returns { ok, info, busy }.
 */
export async function confirmRestart(ctx, { title, message, confirmLabel, busyHint = false, cards = [], names = new Map() } = {}) {
  const { kit, t, fmt } = ctx;
  const info = await restartInfo(ctx, { cards, names });
  const busy = info.busy || (busyHint ? 1 : 0);
  const bullets = [];
  if (busy) bullets.push(t('restartBusy', { count: busy }));
  bullets.push(t('restartAgents', { list: fmt.list(info.agents) }));
  bullets.push(info.chatApps.length ? t('restartChatApps', { list: fmt.list(info.chatApps) }) : t('restartNoChatApps'));
  bullets.push(t('restartRoutines'), t('restartHermex'), t('restartStudio'));
  const ok = await kit.confirm({
    title: title || t('restartTitle'),
    message: message || t('restartMessage'),
    bullets,
    confirmLabel: busy ? t('restartAnyway') : (confirmLabel || t('restartConfirm')),
    tone: busy ? 'destructive' : 'consequential',
  });
  return { ok, info, busy };
}

/** Wait for a new, running gateway (lib/gateway-restart.mjs); onStage('stopping' | 'starting'). */
export async function waitForReturn(beforeBootId, onStage = () => {}) {
  const [{ waitForGatewayReturn }, { studioListener }] = await Promise.all([
    import('../../../lib/gateway-restart.mjs'),
    import('../../../lib/gateway-native.mjs'),
  ]);
  return waitForGatewayReturn({ baseUrl: studioListener(), beforeBootId, onProgress: ({ stage }) => onStage(stage) });
}

/** Restart Hermes behind the confirm, then follow it in an Activity sheet. Resolves true once Hermes is back. */
export async function restartHermes(ctx, { busyHint = false, cards = [], names = new Map(), onBack = null } = {}) {
  const { kit, api, t } = ctx;
  if (ctx.readOnly) return false;
  const { ok, info } = await confirmRestart(ctx, { busyHint, cards, names });
  if (!ok) return false;
  const act = kit.activity({
    title: t('restartActivity'),
    phases: [{ afterMs: 0, text: t('restartStopping') }],
    onHide: () => kit.toast({ kind: 'info', title: t('restartHidden') }),
  });
  try {
    await api.rest('/api/gateway/restart', { method: 'POST', profile: ctx.scope.get(), timeoutMs: 20_000 });
  } catch (error) {
    act.fail(error);
    return false;
  }
  const result = await waitForReturn(info.bootId, (stage) => act.setPhase(stage === 'starting' ? t('restartStarting') : t('restartStopping')));
  if (result?.ok) act.done({ ok: true, title: t('restartDone'), detail: t('restartDoneText') });
  else act.done({ ok: false, title: t('restartTimeout') });
  onBack?.(result);
  return Boolean(result?.ok);
}

// ---------------------------------------------------------------------------------------------------------------
// Add a chat app

export function openAddChatApp(ctx, { available = [], onInstalled = null } = {}) {
  const { kit, api, t } = ctx;
  const h = kit.h;
  const profile = ctx.scope.get();
  let sheet = null;
  const rows = available.map((row) => {
    const badge = row.badge === 'official' ? kit.badge({ text: t('badgeOfficial'), tone: 'accent' }) : row.badge === 'verified' ? kit.badge({ text: t('badgeVerified'), tone: 'outline-ok' }) : null;
    const blocked = Boolean(row.blocked);
    const install = blocked ? null : kit.button({ label: t('addInstall'), size: 'small', kind: 'primary', icon: 'download',
      onClick: () => { sheet?.close(null); void install_(row); } });
    if (install && ctx.readOnly) kit.disableForReadOnly(install);
    return h('div', { class: ['hs-conn-catalog-row', blocked && 'is-blocked'], dataset: { name: row.name } },
      kit.monogram(row.title || row.name, { id: row.name, size: 32, glyph: 'message' }),
      h('div', { class: 'hs-conn-catalog-text' },
        h('div', { class: 'hs-conn-catalog-title' }, h('strong', { text: row.title || row.name }), badge, blocked ? kit.badge({ text: t('addBlocked'), tone: 'warn' }) : null),
        row.summary ? h('p', { text: row.summary }) : null,
        row.disclosure ? h('p', { class: 'hs-conn-note', text: row.disclosure }) : null,
        blocked ? h('p', { class: 'hs-conn-blocked', text: row.blocked_reason || '' }) : null,
        blocked && row.install_command ? commandBox(ctx, row.install_command) : null),
      install?.el);
  });
  sheet = kit.sheet({
    title: t('addTitle'),
    subtitle: t('sheetSubtitle', { agent: profile }),
    size: 'medium',
    body: h('div', { class: 'hs-conn-catalog' },
      h('p', { class: 'hs-conn-flow-phase', text: t('addIntro', { agent: profile }) }),
      rows.length ? h('div', { class: 'hs-conn-catalog-list' }, ...rows) : kit.emptyState({ icon: 'message', title: t('addNone', { agent: profile }) })),
    actions: [{ id: 'cancel', label: ctx.common('close'), kind: 'cancel' }],
  });

  async function install_(row) {
    const name = row.title || row.name;
    const act = kit.activity({
      title: t('installTitle', { name }),
      phases: [{ afterMs: 0, text: t('installFetching') }, { afterMs: 4000, text: t('installChecking') }, { afterMs: 9000, text: t('installInstalling') }],
      onHide: () => kit.toast({ kind: 'info', title: t('installHidden', { name }) }),
    });
    let result;
    try {
      result = await api.rest(`/api/messaging/catalog/${encodeURIComponent(row.name)}/install`, { method: 'POST', profile, body: { profile }, timeoutMs: 300_000 });
    } catch (error) {
      act.fail(error);
      return;
    }
    if (result?.ok) {
      const warnings = Array.isArray(result.warnings) ? result.warnings.filter(Boolean) : [];
      act.done({ ok: true, title: t('installDone', { name, agent: profile }), detail: warnings.length ? warnings.join(' ') : t('installDoneText') });
      onInstalled?.(result);
    } else {
      act.done({ ok: false, title: t('installFailed', { name }), detail: String(result?.error || ''),
        actions: result?.install_command ? [{ label: t('copyCommand'), onClick: () => globalThis.HSNative?.call?.('clipboard.writeText', { text: result.install_command }) }] : [] });
    }
  }
  return sheet;
}

// ---------------------------------------------------------------------------------------------------------------
// The tab

export async function mountMessaging(root, ctx) {
  const { kit, api, t, fmt } = ctx;
  const h = kit.h;
  const frame = ctx.frame;
  const state = {
    payload: null, cards: [], signature: '', filter: 'all', visible: false, loaded: false, stale: false, loadToken: 0,
    errors: [], readOnlySkipped: [], restartWaiting: 0, openSheet: null, inflight: null,
  };
  let resolveReady;
  let ready = new Promise((resolve) => { resolveReady = resolve; });
  const agent = () => ctx.scope.get();
  const launch = () => api.launch?.() || 'default';
  const blockedByReadOnly = () => ctx.readOnly && ctx.readOnlyTier === 'A';
  const body = h('div', { class: 'hs-conn-messaging' });
  root.append(body);

  const filter = kit.segmented({
    items: [{ id: 'all', title: t('filterAll') }, { id: 'connected', title: t('filterConnected') }, { id: 'attention', title: t('filterAttention') }, { id: 'off', title: t('filterOff') }],
    value: 'all', role: 'radiogroup', ariaLabel: t('filterLabel'),
    onChange: (id) => { state.filter = id; render(); },
  });

  function names() {
    return new Map(state.cards.map((card) => [card.id, card.name || card.id]));
  }

  function statusOf(card) {
    const status = platformStatus(card, { profile: agent(), launch: launch() });
    const key = `state${status.key[0].toUpperCase()}${status.key.slice(1)}`;
    const label = status.key === 'unknown' ? (status.raw ? status.raw.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : t('stateUnknown')) : t(key);
    return { ...status, label };
  }

  function setChrome() {
    if (!state.visible) return;
    if (blockedByReadOnly()) {
      frame.setToolbar([]);
      frame.setPrimary(null);
    } else if (!state.payload) {
      frame.setToolbar([]);
      frame.setPrimary(null);
    } else {
      frame.setToolbar([filter]);
      frame.setPrimary({ label: t('primaryAddChatApp'), icon: 'plus', onClick: () => addChatApp() });
    }
    frame.setSubtitle(state.cards.length ? t('messagingSubtitle', { count: state.cards.length, connected: fmt.num(groupCounts(state.cards, { profile: agent(), launch: launch() }).connected) }) : t('subtitle'));
  }

  function load(opts = {}) {
    const run = loadNow(opts);
    state.inflight = run;
    return run;
  }

  async function loadNow({ quiet = false } = {}) {
    const token = ++state.loadToken;
    state.stale = false;
    if (blockedByReadOnly()) {
      state.readOnlySkipped = ['GET /api/messaging/platforms', 'GET /api/messaging/relay'];
      body.replaceChildren(kit.readOnlyState({ tier: 'B1', host: CATALOG_HOST, what: 'outbound' }));
      state.loaded = true;
      setChrome();
      resolveReady?.();
      return;
    }
    if (!state.payload && !quiet) body.replaceChildren(kit.skeleton({ kind: 'cards', count: 8 }));
    else frame.setFreshness('updating');
    try {
      const payload = await api.rest('/api/messaging/platforms', { profile: agent(), signal: ctx.signal });
      if (token !== state.loadToken) return;
      state.payload = payload;
      state.cards = Array.isArray(payload?.platforms) ? payload.platforms : [];
      state.signature = String(payload?.signature || '');
      state.errors = [];
      render();
      frame.setFreshness(new Date());
    } catch (error) {
      if (token !== state.loadToken) return;
      if (error?.name === 'AbortError' || error?.kind === 'aborted') {
        if (!ctx.signal.aborted && state.visible) return loadNow({ quiet }); // cut off by a re-show: run again
        state.stale = true; resolveReady?.(); return;
      }
      state.errors = [error?.kind || 'error'];
      if (!state.payload) body.replaceChildren(kit.errorState({ error, onRetry: () => load() }));
      else kit.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
    }
    state.loaded = true;
    setChrome();
    resolveReady?.();
  }

  function card(platform) {
    const status = statusOf(platform);
    let detail = '';
    if (status.key === 'setup') { const missing = missingFields(platform); detail = missing.length ? t('cardNeeds', { fields: missing.join(', ') }) : (platform.description || ''); }
    else if (platform.error_message && status.group !== 'off') detail = platform.error_message;
    else if (status.key === 'shared') detail = t('cardMirrored');
    else if (platform.home_channel?.name && status.group === 'connected') detail = t('cardHome', { name: platform.home_channel.name });
    else detail = platform.description || '';
    const byline = kit.statusDot({ tone: status.tone, pulse: status.pulse, label: status.label });
    byline.title = status.label; // the full label when the card is too narrow for it (w1check)
    const handle = kit.card({
      id: platform.id,
      media: kit.monogram(platform.name || platform.id, { id: platform.id, size: 36, glyph: 'message' }),
      title: platform.name || platform.id,
      byline,
      body: detail,
      onOpen: () => openSheet(platform.id),
    });
    handle.el.classList.add('hs-conn-platform-card');
    handle.el.dataset.group = status.group;
    return handle;
  }

  function render() {
    if (!state.payload) return;
    const opts = { profile: agent(), launch: launch() };
    const counts = groupCounts(state.cards, opts);
    for (const id of GROUPS) filter.setCount(id, id === 'all' ? null : (counts[id] || null));
    const shown = state.cards.filter((platform) => state.filter === 'all' || platformStatus(platform, opts).group === state.filter);
    const nodes = [];
    const waiting = restartCount(state.cards) || state.restartWaiting;
    if (waiting) {
      const callout = kit.infoCallout({ tone: 'warn', text: t('restartBanner', { count: waiting }), action: { label: t('restartAction'), kind: 'secondary', onClick: () => restart() } });
      if (ctx.readOnly) callout.querySelectorAll('button').forEach((button) => kit.disableForReadOnly(button));
      nodes.push(callout);
    }
    nodes.push(shown.length ? kit.cardGrid({ minWidth: 220, items: shown, renderItem: card }).el : h('p', { class: 'hs-conn-none', text: t('groupEmpty') }));
    body.replaceChildren(...nodes);
  }

  function openSheet(id) {
    const platform = state.cards.find((item) => item.id === id);
    if (!platform) return null;
    const sheet = openPlatformSheet(ctx, {
      card: platform,
      status: statusOf(platform),
      onSaved: (outcome) => { if (outcome.kind === 'restart') state.restartWaiting = Math.max(state.restartWaiting, 1); void load({ quiet: true }); },
      onTelegram: () => telegram(),
    });
    state.openSheet = id;
    sheet.result.then(() => { if (state.openSheet === id) state.openSheet = null; });
    return sheet;
  }

  function telegram() {
    return openTelegramSetup(ctx, { onDone: () => { state.restartWaiting = 0; void load({ quiet: true }); } });
  }

  function addChatApp() {
    if (!state.payload) return null;
    return openAddChatApp(ctx, { available: Array.isArray(state.payload.available) ? state.payload.available : [], onInstalled: () => load({ quiet: true }) });
  }

  async function restart(opts = {}) {
    const ok = await restartHermes(ctx, { ...opts, cards: state.cards, names: names(), onBack: () => { state.restartWaiting = 0; void load({ quiet: true }); } });
    return ok;
  }

  // ---------- signature poll and events ----------
  let pollTimer = 0;
  let pollGen = 0;
  async function checkSignature() {
    try {
      const answer = await api.rest('/api/messaging/platforms/signature', { profile: agent() });
      const signature = String(answer?.signature || '');
      if (blockedByReadOnly()) state.signature = signature;
      else if (state.payload && signature && signature !== state.signature) await load({ quiet: true });
    } catch { /* the next tick tries again */ }
  }
  function startPolling() {
    stopPolling();
    const gen = pollGen;
    // Paused while the window is hidden (integ-runtime F2); onWindowVisible below checks once and resumes.
    const loop = async () => {
      if (gen !== pollGen || !state.visible || !kit.windowVisible()) return;
      await checkSignature();
      if (gen === pollGen && state.visible && kit.windowVisible()) pollTimer = setTimeout(loop, SIGNATURE_POLL_MS);
    };
    pollTimer = setTimeout(loop, SIGNATURE_POLL_MS);
  }
  function stopPolling() { pollGen += 1; clearTimeout(pollTimer); pollTimer = 0; }
  const offWindow = kit.onWindowVisible(() => {
    if (!state.visible || !state.loaded) return;
    void checkSignature();
    startPolling();
  });

  let changedTimer = 0;
  ctx.events.on('platforms.changed', () => {
    clearTimeout(changedTimer);
    changedTimer = setTimeout(() => { if (state.visible) void checkSignature(); else state.stale = true; }, CHANGED_DEBOUNCE_MS);
  });
  const offScope = ctx.scope.onChange(() => {
    state.payload = null; state.cards = []; state.signature = ''; state.restartWaiting = 0;
    if (state.visible) void load(); else state.stale = true;
  });

  return {
    async show({ params = {} } = {}) {
      state.visible = true;
      setChrome();
      // A load started before this show may have been aborted (ctx.signal is renewed on a show after a hide).
      if (state.inflight) { try { await state.inflight; } catch { /* handled in load */ } }
      if (!state.loaded || state.stale || (!state.payload && !blockedByReadOnly())) {
        ready = new Promise((resolve) => { resolveReady = resolve; });
        await load();
      } else {
        void load({ quiet: true });
      }
      startPolling();
      if (params.id) openSheet(String(params.id));
      else if (params.add) addChatApp();
      else if (params.telegram) telegram();
      else if (params.restart) void restart();
    },
    hide() { state.visible = false; stopPolling(); clearTimeout(changedTimer); },
    async refresh() { await load(); },
    get ready() { return ready; },
    restart,
    confirmRestart: (opts = {}) => confirmRestart(ctx, { ...opts, cards: state.cards, names: names() }),
    platformNames: names,
    debugState() {
      const counts = groupCounts(state.cards, { profile: agent(), launch: launch() });
      return { tab: 'messaging', loaded: state.loaded, filter: state.filter, signature: state.signature, openSheet: state.openSheet,
        counts: { ...counts, restart: restartCount(state.cards), available: state.payload?.available?.length ?? null }, errors: state.errors, readOnlySkipped: state.readOnlySkipped };
    },
    unmount() { offScope(); offWindow(); stopPolling(); clearTimeout(changedTimer); body.remove(); },
  };
}
