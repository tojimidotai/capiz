// Capiz › Agents (DESIGN §6.9, BUILD-PLAN §7 P-agents). Every agent (Hermes profile) on this Mac: a roster on
// the left (avatar, model, latest chat, attention) with the Bot Mode card under it, and the selected agent on the right
// with Overview · Instructions · Model · Abilities · Advanced. New agent… creates one with profiles.create.
//   Roster:  GET /api/profiles (model, provider, gateway_running; the RPC fills them only for the socket's own agent,
//            routines-agents K8) + profiles.list {include_sessions:true} (latest chat, Bot Chat, worker chat,
//            has_avatar) + profiles.get_asset avatars (data URLs; monogram otherwise) + identify's served names.
//            Re-read on show, window focus (after 30 s), every 30 s while visible, sessions.changed (debounced) and after
//            the page's own writes. 1.0.7 has no profiles.changed event (routines-agents §3.5).
//   Attention per agent (roster badge): routines that need attention (the Routines page rule, copied), setup errors,
//            no model, not served yet, an unfinished delete. Reads: GET /api/cron/jobs and /api/config/issues per agent.
//   Read-only test: every read is Tier A except model.options (B2), which is never sent below B2 (the Model tab shows
//            the read-only state); New agent, Save, the model and approval pop-ups, Rename, Delete, Export and Edit
//            description are off with the reason. Bot Mode is a Capiz setting and keeps working.
// The page is not agent-scoped (scope 'gateway': no scope pop-up; the roster is the picker). Links to other pages set
// the shared page scope to the agent first.
// Stage 3 (T2 s3-card; DESIGN-3 §6.10), behind hs.studio.flags.agentCard (and .directChats for the Bot Mode card):
// New agent… and Customise… open the agent card (window.__hsTeam.openAgentCard, registered by studio/team/agent-card.mjs;
// a page never imports a team module); roster and header avatars are kit.agentAvatar with the record from
// __hsTeam.pictureOf; the page re-reads the roster on hs:team-changed. With the flag off (or the card module absent) the
// Stage 2 sheets and tiles stay.

import { isAbort } from '../../api.mjs';
import { studioStore } from '../../store.mjs';
import { rediscoverStudioGateway } from '../../../lib/gateway-native.mjs';
import * as logic from './logic.mjs';
import { createData } from './data.mjs';
import { createRoster } from './roster.mjs';
import { createDetail } from './detail.mjs';
import { createBotModeCard } from './botmode.mjs';
import { createActions } from './actions.mjs';
import { openCreate } from './create.mjs';

export const page = Object.freeze({
  id: 'agents',
  title: 'Team',
  icon: 'agents',
  scope: 'gateway',
  tabs: Object.freeze(logic.DETAIL_TABS.map((id) => Object.freeze({ id, title: id }))),
  defaultTab: 'overview',
});

const POLL_MS = 30_000;
const STARTING_POLL_MS = 4_000;
const IDENTIFY_EVERY_MS = 5_000;
const FOCUS_STALE_MS = 30_000;
const EVENT_DEBOUNCE_MS = 1_500;

export async function mount(root, ctx) {
  const { kit, t } = ctx;
  const h = kit.h;
  const data = createData(ctx);
  const state = {
    visible: false,
    loaded: false,
    loading: null,
    rows: [],
    rest: null,
    restError: null,
    rpcError: null,
    unfinished: [],
    selected: '',
    tab: 'overview',
    at: 0,
    avatars: new Map(),
    avatarTried: new Set(),
    loadingAvatars: new Set(),
    busy: new Set(),
    pollTimer: 0,
    eventTimer: 0,
    stale: false,
    banner: null,
    bannerKey: '',
    offlineBanner: null,
    activity: 0,
    activityName: '',
    readOnlySkipped: [],
    identifyAt: 0,
  };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  // Stage 3 flags (a stored boolean wins; otherwise on).
  const flags = { agentCard: true, directChats: true };
  try {
    const [card, direct] = await Promise.all([studioStore.get('flags.agentCard'), studioStore.get('flags.directChats')]);
    flags.agentCard = logic.flagOn(card);
    flags.directChats = logic.flagOn(direct);
  } catch { /* defaults */ }

  // ---------- frame ----------
  const frame = kit.pageFrame({
    page: 'agents',
    title: t('title'),
    subtitle: t('loadingSubtitle'),
    icon: 'agents',
    primary: { label: t('newAgent'), icon: 'plus', onClick: () => { void newAgent(); } },
    overflow: () => [
      ...(flags.directChats ? [] : [{ id: 'botmode', title: t('openBotMode') }, { separator: true }]),
      { id: 'refresh', title: t('refreshList') },
    ],
    onOverflow: (id) => {
      if (id === 'botmode') botCard.open();
      else if (id === 'refresh') void refresh({ reason: 'manual' });
    },
    onRefresh: () => { void refresh({ reason: 'manual' }); },
    layout: 'l3',
  });
  frame.root.classList.add('hs-ag-frame');
  root.append(frame.root);

  const env = {
    ctx, t, data,
    avatars: state.avatars,
    rows: () => state.rows,
    rowOf: (name) => state.rows.find((row) => row.name === name) || null,
    unfinished: () => state.unfinished,
    refreshRoster: (opts) => loadRoster({ quiet: true, ...(opts || {}) }),
    rediscover: () => rediscoverStudioGateway({ reason: 'agents', force: true }),
    openPage: (pageId, agent, { tab, params } = {}) => {
      if (agent) ctx.api.scope.set(agent);
      return ctx.router.go(pageId, { ...(tab ? { tab } : {}), ...(params ? { params } : {}) });
    },
    onRoutines: () => renderRoster(),
    onTabShown: (tab) => { state.tab = tab; noteSkipped(); },
    setBusy: (name, on) => { if (on) state.busy.add(name); else state.busy.delete(name); },
    setActivity: (count, name) => {
      state.activity = count;
      state.activityName = name || '';
      frame.setActivity(count, null, count ? t('activityCreating', { name: state.activityName }) : '');
    },
    flags,
    /** The agent card is on and its module registered its opener. */
    cardOn: () => flags.agentCard && typeof globalThis.__hsTeam?.openAgentCard === 'function',
    /** Open the agent card (customise a name, or {create:true}); the roster follows through hs:team-changed. */
    openCard: (target) => globalThis.__hsTeam.openAgentCard(target),
    /** The picture record kit.agentAvatar draws for a roster row (null while the card flag is off). */
    pictureFor: (row) => pictureFor(row),
  };
  function pictureFor(row) {
    if (!flags.agentCard || !row) return null;
    const src = state.avatars.get(row.name) || '';
    const tried = state.avatarTried.has(row.name);
    const asset = src ? { found: true, src } : (row.hasAvatar !== true || (tried && !state.loadingAvatars.has(row.name)) ? { found: false } : undefined);
    const resolve = globalThis.__hsTeam?.pictureOf;
    if (typeof resolve === 'function') {
      try { return resolve(logic.identityRow(row), { asset }); } catch { /* fall back below */ }
    }
    return src ? { kind: 'image', src } : { kind: 'fallback' };
  }
  const actions = createActions(env);
  env.actions = actions;
  const botCard = createBotModeCard({ ctx, t, direct: flags.directChats });
  const roster = createRoster({
    ctx, t,
    botCard,
    pictureFor: (row) => pictureFor(row),
    onSelect: (name) => { void select(name, { focusDetail: false }); },
    menuFor: (row) => actions.menuItems(row),
  });
  const detail = createDetail(env);

  const rosterCol = h('div', { class: 'hs-ag-col hs-ag-roster-col' }, roster.el);
  const detailCol = h('div', { class: 'hs-ag-col hs-ag-detail-col' }, detail.el);
  const split = h('div', { class: 'hs-ag-split' }, rosterCol, detailCol);
  const stateSlot = h('div', { class: 'hs-ag-state', hidden: true });
  frame.body.append(split, stateSlot);
  frame.watchScroll(rosterCol);
  frame.watchScroll(detailCol);

  // ---------- roster ----------
  function attentionCounts() {
    const counts = new Map();
    for (const row of state.rows) {
      const jobs = data.peek(row.name, 'routines');
      const issues = logic.normaliseIssues(data.peek(row.name, 'issues'));
      const items = logic.attentionItems({ row, routines: jobs ? logic.routineSummary(jobs, row.name) : null, issues, unfinished: state.unfinished });
      counts.set(row.name, items.length);
    }
    return counts;
  }

  // rev a11y-perf-1: the 30 s poll, the avatar and the attention reads re-render the roster and the current tab; a
  // control with keyboard focus (a roster row, an Overview row, the Model pop-up, Rename…) gets it back afterwards.
  function renderRoster() {
    kit.keepFocus(root, () => roster.render({ rows: state.rows, selected: state.selected, avatars: state.avatars, attention: attentionCounts(), loading: !state.loaded }));
  }

  function updateDetail() {
    kit.keepFocus(root, () => detail.update());
  }

  function renderSubtitle() {
    if (!state.loaded) return;
    if (!state.rows.length) { frame.setSubtitle(state.restError || state.rpcError ? t('subtitleError') : t('subtitleCount', { count: 0 })); return; }
    const active = ctx.api.active();
    const parts = [t('subtitleCount', { count: state.rows.length })];
    if (active && state.rows.some((row) => row.name === active)) parts.push(t('subtitleActive', { name: active }));
    frame.setSubtitle(parts.join(' · '));
  }

  function renderBanners() {
    const key = state.unfinished.map((item) => `${item.name}:${item.message}`).join('|');
    if (key !== state.bannerKey) {
      state.banner?.();
      state.banner = null;
      state.bannerKey = key;
      if (state.unfinished.length) {
        const first = state.unfinished[0];
        state.banner = frame.showBanner({ tone: 'warn', text: state.unfinished.length === 1 ? t('unfinishedBanner', { name: first.name, message: first.message || t('unfinishedNoMessage') }) : t('unfinishedBannerMany', { count: state.unfinished.length }) });
      }
    }
    const offline = state.rows.length && state.restError && state.rpcError && ['offline', 'timeout', 'unavailable'].includes(state.restError.kind);
    frame.root.classList.toggle('hs-ag-offline', Boolean(offline));
    if (offline && !state.offlineBanner) {
      state.offlineBanner = frame.showBanner({ tone: 'warn', text: ctx.common('offlineBanner'), action: { label: ctx.common('tryNow'), onClick: () => { void refresh({ reason: 'retry' }); } } });
    } else if (!offline && state.offlineBanner) {
      state.offlineBanner();
      state.offlineBanner = null;
    }
  }

  function showState(node) {
    split.hidden = Boolean(node);
    stateSlot.hidden = !node;
    stateSlot.replaceChildren(...(node ? [node] : []));
  }

  async function loadAvatars() {
    const wanted = state.rows.filter((row) => row.served && row.hasAvatar !== false && !state.avatarTried.has(row.name));
    await Promise.all(wanted.map(async (row) => {
      state.avatarTried.add(row.name);
      state.loadingAvatars.add(row.name);
      try {
        const src = await data.get(row.name, 'avatar', { ttl: Number.POSITIVE_INFINITY });
        if (src) state.avatars.set(row.name, src); else state.avatars.delete(row.name);
      } catch (error) {
        if (isAbort(error)) state.avatarTried.delete(row.name);
      } finally {
        state.loadingAvatars.delete(row.name);
      }
    }));
    renderRoster();
    updateDetail();
  }

  async function loadAttention() {
    const rows = state.rows.filter((row) => row.served);
    await Promise.all(rows.flatMap((row) => [
      data.get(row.name, 'routines').catch(() => null),
      data.get(row.name, 'issues').catch(() => null),
    ]));
    if (state.visible) renderRoster();
  }

  /** Read the roster; select (wanted ?? previous ?? scope ?? active). quiet: keep the current view while it loads. */
  async function loadRoster({ quiet = false, select: wanted = '', tab = null, confirmDirty = true, announce = false } = {}) {
    if (state.loaded) frame.setFreshness('updating');
    const run = (async () => {
      const result = await data.roster();
      if ((isAbort(result.restError) || isAbort(result.rpcError)) && !result.rest && !result.rpc) return;
      state.restError = result.restError && !isAbort(result.restError) ? result.restError : null;
      state.rpcError = result.rpcError && !isAbort(result.rpcError) ? result.rpcError : null;
      if (result.rest || result.rpc) {
        const previousRows = state.rows;
        let served = ctx.api.profiles();
        // An agent Hermes lists but identify doesn't name yet: made elsewhere (terminal, another app) or still starting.
        // Ask identify again (at most every 5 s) before showing it as "Starting…", so Capiz can mint tickets for it.
        // fix2 (recheck-2): also when identify still names an agent Hermes no longer lists (deleted or renamed elsewhere),
        // so the scopes and the other pages move off it (hs:gateway-rediscovered {profilesChanged, removed}).
        const names = [...new Set([...(result.rest?.profiles || []), ...(result.rpc?.profiles || [])].map((row) => String(row?.name || '').trim()).filter(Boolean))];
        const listedGone = names.length > 0 && served.some((name) => name !== ctx.api.launch() && !names.includes(name));
        if ((names.some((name) => !served.includes(name)) || listedGone) && Date.now() - state.identifyAt > IDENTIFY_EVERY_MS) {
          state.identifyAt = Date.now();
          try { await env.rediscover(); } catch { /* keep the old list */ }
          served = ctx.api.profiles();
        }
        state.rows = logic.mergeRoster(result.rest, result.rpc, { served, active: ctx.api.active() });
        // A read that failed keeps the other half from the last good read (e.g. the model from REST).
        if (!result.rest && previousRows.length) {
          for (const row of state.rows) {
            const old = previousRows.find((item) => item.name === row.name);
            if (old && !row.model) { row.model = old.model; row.provider = old.provider; }
          }
        }
        if (result.rest) state.unfinished = logic.unfinishedDeletes(result.rest);
        state.at = Date.now();
        state.loaded = true;
        state.stale = false;
        for (const name of [...state.avatars.keys()]) if (!state.rows.some((row) => row.name === name)) state.avatars.delete(name);
        showState(null);
      } else if (!state.rows.length) {
        state.loaded = true;
        showState(kit.errorState({ error: state.restError || state.rpcError, onRetry: () => { void refresh({ reason: 'retry' }); } }));
      } else if (announce && (state.restError || state.rpcError)) {
        // w3check: a Refresh the user asked for that fails keeps the last list and says so (as Kanban and Memory do);
        // background polls stay quiet.
        const error = state.restError || state.rpcError;
        ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.fullMessage ?? error?.message ?? '' });
      }
      frame.setFreshness(state.at ? new Date(state.at) : null);
      renderSubtitle();
      renderBanners();
      if (state.rows.length) {
        const next = logic.pickSelection(state.rows, { wanted, previous: state.selected, scope: ctx.api.scope.get(), active: ctx.api.active() });
        if (next !== detail.name) await select(next, { tab, confirmDirty, focusDetail: false });
        else { state.selected = next; renderRoster(); updateDetail(); if (tab) await detail.setTab(tab); }
        void loadAvatars();
        void loadAttention();
      } else if (state.loaded && !stateSlot.childNodes.length) {
        showState(kit.emptyState({ icon: 'agents', title: t('emptyTitle'), message: t('emptyMessage') }));
      }
      resolveReady();
    })();
    state.loading = run;
    try { await run; } finally {
      if (state.loading === run) state.loading = null;
      schedulePoll();
    }
  }

  async function select(name, { tab = null, confirmDirty = true, focusDetail = false } = {}) {
    if (!name) return false;
    const ok = await detail.select(name, { tab: tab || state.tab, confirmDirty });
    if (!ok) { renderRoster(); return false; }
    state.selected = name;
    state.tab = detail.tab;
    renderRoster();
    roster.scrollToSelected();
    if (focusDetail) detailCol.querySelector('.hs-ag-dname')?.focus?.();
    return true;
  }

  function schedulePoll() {
    clearTimeout(state.pollTimer);
    // Paused while the window is hidden (integ-runtime F2); coming back reloads once, which reschedules.
    if (!state.visible || !kit.windowVisible()) return;
    // Faster while an agent is starting, so it turns ready soon after Hermes serves it.
    const starting = state.rows.some((row) => row.status === 'starting');
    state.pollTimer = setTimeout(() => { if (state.visible && kit.windowVisible()) void loadRoster({ quiet: true }); }, starting ? STARTING_POLL_MS : POLL_MS);
  }
  kit.onWindowVisible(() => { if (state.visible) void loadRoster({ quiet: true }); });

  function queueRoster() {
    if (!state.visible) { state.stale = true; return; }
    clearTimeout(state.eventTimer);
    state.eventTimer = setTimeout(() => { void loadRoster({ quiet: true }); }, EVENT_DEBOUNCE_MS);
  }

  function noteSkipped() {
    const modelView = detail.view('model');
    state.readOnlySkipped = modelView?.skipped?.() ? ['model.options'] : [];
  }

  ctx.events.on('sessions.changed', () => queueRoster());
  ctx.events.on('skills.changed', () => {
    data.invalidate('', 'skills', 'describe');
    if (state.visible) void detail.reload({ force: false });
  });
  ctx.events.on('cron.changed', () => {
    data.invalidate(ctx.api.launch(), 'routines');
    if (state.visible) { void loadAttention(); if (detail.tab === 'overview') void detail.reload({ force: false }); }
  });
  const onFocus = () => { if (state.visible && Date.now() - state.at > FOCUS_STALE_MS) void loadRoster({ quiet: true }); };
  const onProfileChanged = () => {
    state.rows = state.rows.map((row) => ({ ...row, isActive: row.name === ctx.api.active() }));
    renderSubtitle();
    renderRoster();
    updateDetail();
  };
  globalThis.addEventListener?.('focus', onFocus);
  globalThis.addEventListener?.('hs:profile-changed', onProfileChanged);
  // Stage 3: the agent card saved an identity or created an agent (or another surface did): forget that agent's picture
  // and description, then read the roster again (selecting a new agent). A team module that loads late repaints avatars.
  const onTeamChanged = (event) => {
    const detail = event?.detail || {};
    const profile = typeof detail.profile === 'string' ? detail.profile : '';
    if (detail.reason !== 'identity' && detail.reason !== 'roster') return;
    if (profile) {
      state.avatars.delete(profile);
      state.avatarTried.delete(profile);
      roster.forgetAvatar(profile);
      data.invalidate(profile, 'avatar', 'describe');
    }
    if (!state.visible) { state.stale = true; return; }
    void loadRoster({ quiet: true, select: detail.reason === 'roster' && profile ? profile : '', confirmDirty: false });
  };
  const onTeamModule = () => { if (state.visible) { renderRoster(); updateDetail(); } };
  globalThis.addEventListener?.('hs:team-changed', onTeamChanged);
  globalThis.addEventListener?.('hs:team-module', onTeamModule);

  // ---------- actions ----------
  async function newAgent(initial = {}) {
    if (ctx.readOnly) return null;
    return openCreate(env, initial); // the agent card in create mode when it is on (create.mjs)
  }

  async function refresh({ reason = 'manual' } = {}) {
    if (reason === 'manual' || reason === 'retry') {
      data.bump();
      state.avatarTried.clear();
      void botCard.refresh();
    }
    await loadRoster({ quiet: true, announce: reason === 'manual' || reason === 'retry' });
    await detail.reload({ force: true });
  }

  async function handleParams(params = {}, tab = null) {
    const wanted = String(params?.select || params?.agent || params?.id || '');
    if (wanted && wanted !== state.selected && state.rows.some((row) => row.name === wanted)) await select(wanted, { tab });
    else if (tab && tab !== detail.tab) await detail.setTab(tab);
    if (params?.create && !ctx.readOnly) void newAgent(typeof params.create === 'object' ? params.create : {});
  }

  renderRoster();

  return {
    /**
     * fix2 (recheck-2): Hermes stopped serving these agents (deleted or renamed, here or outside Capiz): forget what
     * was read for them and read the roster again (now if the page is visible, else on its next show).
     */
    forgetAgents(names = []) {
      const gone = (Array.isArray(names) ? names : []).map((name) => String(name || '').trim()).filter(Boolean);
      if (!gone.length) return false;
      for (const name of gone) data.forget(name);
      state.stale = true;
      if (state.visible) void loadRoster({ quiet: true });
      return true;
    },
    async show({ tab = null, params = {} } = {}) {
      state.visible = true;
      const wantedTab = logic.DETAIL_TABS.includes(tab) ? tab : null;
      if (wantedTab) state.tab = wantedTab;
      const wanted = String(params?.select || params?.agent || params?.id || '');
      if (!state.loaded || state.stale || Date.now() - state.at > FOCUS_STALE_MS) {
        await loadRoster({ quiet: state.loaded, select: wanted, tab: wantedTab });
      } else {
        renderSubtitle();
        renderRoster();
        schedulePoll();
      }
      void botCard.refresh();
      await handleParams(params, wantedTab);
      // A read the last hide cut short is fetched again (cached ones answer at once).
      if (state.loaded && detail.name) void detail.reload({ force: false });
    },
    hide() {
      state.visible = false;
      clearTimeout(state.pollTimer);
      clearTimeout(state.eventTimer);
      data.abort();
      detail.hide();
    },
    async refresh({ reason = 'manual' } = {}) { await refresh({ reason }); },
    ready,
    debugState() {
      const attention = Object.fromEntries(attentionCounts());
      return {
        profile: state.selected,
        tab: detail.tab,
        loaded: state.loaded,
        counts: {
          agents: state.rows.length,
          served: state.rows.filter((row) => row.served).length,
          starting: state.rows.filter((row) => row.status === 'starting').map((row) => row.name),
          avatars: [...state.avatars.keys()],
          attention,
        },
        selected: state.selected,
        errors: [state.restError && `rest:${state.restError.kind}`, state.rpcError && `rpc:${state.rpcError.kind}`].filter(Boolean),
        readOnlySkipped: state.readOnlySkipped,
        rows: state.rows.map((row) => ({ name: row.name, model: row.model, provider: row.provider, active: row.isActive, status: row.status, last: row.lastSession?.title || '' })),
        unfinished: state.unfinished.map((item) => item.name),
        botMode: { known: botCard.known, enabled: botCard.enabled },
        flags: { ...flags },
        cardOn: env.cardOn(),
        pictures: Object.fromEntries(state.rows.map((row) => [row.name, pictureFor(row)?.kind || null])),
        activity: state.activity,
        detail: detail.debug(),
      };
    },
    unmount() {
      clearTimeout(state.pollTimer);
      clearTimeout(state.eventTimer);
      state.visible = false;
      data.abort();
      globalThis.removeEventListener?.('focus', onFocus);
      globalThis.removeEventListener?.('hs:profile-changed', onProfileChanged);
      globalThis.removeEventListener?.('hs:team-changed', onTeamChanged);
      globalThis.removeEventListener?.('hs:team-module', onTeamModule);
      botCard.dispose();
      detail.dispose();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
