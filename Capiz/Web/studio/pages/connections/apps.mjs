// Capiz: Connections › Apps (DESIGN §6.2, connections.md §2). Hosted apps sign in through the Nous account,
// which every agent shares; each agent has its own "available to this agent" switch (its config.yaml), and the tool
// switches write the account-wide member policy at Nous.
//
// Reads (Tier B2 in the read-only test: they reach portal.nousresearch.com): connectors.catalog, connectors.list
// {owner:{type:'account'}}, connectors.accounts, connectors.policy.get, connectors.tools {slug, refresh:false}.
// Writes: connectors.policy.set (type connector | tools), connectors.accounts.rename / .remove, and the connect flow
// (connect-flow.mjs). Below Tier B2 the tab shows the read-only card and sends nothing.
//
// The pure helpers at the top are node-tested (tests/stage2/conn/tests/apps.test.mjs); this module imports nothing
// that touches the DOM at load time (the kit and the API come in through ctx).

import { isStudioListenerUrl } from '../../../lib/gateway-native.mjs';
import { openConnectFlow, startConnect, isConnectorError } from './connect-flow.mjs';

export const PORTAL_HOST = 'portal.nousresearch.com';
export const FACETS = Object.freeze(['read', 'write', 'destructive', 'unclassified']);
export const ALIAS_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const ACCOUNT_RANK = { active: 0, pending: 1, expired: 2, failed: 3, revoked: 4, inactive: 5 };

// ---------------------------------------------------------------------------------------------------------------
// Pure model

/** Whether an effective policy lets an app run at all (connectors.py 291-324 modes). */
export function policyAllows(effective, slug) {
  if (!effective || typeof effective !== 'object') return true;
  const mode = effective.mode;
  if (mode === 'deny-all') return false;
  if (mode === 'allow') return Array.isArray(effective.connectors) && effective.connectors.includes(slug);
  if (mode === 'deny') return !(Array.isArray(effective.disabled_connectors) && effective.disabled_connectors.includes(slug));
  return true;
}

/** The member layer (the only one Capiz writes), or null. */
export function memberLayer(policy) {
  const layers = Array.isArray(policy?.layers) ? policy.layers : [];
  return layers.find((layer) => layer?.kind === 'member') || null;
}

/** Tools the member layer turns off for an app (what a tools write replaces). */
export function memberDisabledTools(policy, slug) {
  const tools = memberLayer(policy)?.body?.tools;
  return Array.isArray(tools?.[slug]) ? [...tools[slug]] : [];
}

/** Tools an organisation or role layer turns off for an app (Capiz can't turn these back on). */
export function orgDisabledTools(policy, slug) {
  const out = new Set();
  for (const layer of Array.isArray(policy?.layers) ? policy.layers : []) {
    if (!layer || layer.kind === 'member') continue;
    for (const name of Array.isArray(layer.body?.tools?.[slug]) ? layer.body.tools[slug] : []) out.add(name);
  }
  return [...out];
}

/** The member disabled-tools list after switching one tool (order kept, no duplicates). */
export function nextDisabledTools(current, tool, on) {
  const list = [...new Set(Array.isArray(current) ? current : [])];
  if (on) return list.filter((name) => name !== tool);
  if (!list.includes(tool)) list.push(tool);
  return list;
}

/**
 * Merge the four reads into one app list (any of list/accounts/policy may be null when that read failed).
 * Returns { available, apps, memberRevision, hasMember, effective, orgBlocked } where each app is
 * { slug, name, description, category, logoUrl, enabled, connected, connectionStatus, statusReason,
 *   gatewayDisabledTools, accounts (live, best first), retired, orgBlocked, section: 'connected' | 'available' }.
 */
export function mergeApps({ catalog = null, list = null, accounts = null, policy = null } = {}) {
  const rows = Array.isArray(catalog?.connectors) ? catalog.connectors : [];
  const listRows = new Map((Array.isArray(list?.connectors) ? list.connectors : []).map((row) => [row?.connector, row]));
  const accountRows = Array.isArray(accounts?.accounts) ? accounts.accounts : [];
  const effective = policy?.effective || null;
  const member = memberLayer(policy);
  const seen = new Set();
  const apps = [];
  const build = (slug, info) => {
    const row = listRows.get(slug) || null;
    const mine = accountRows.filter((a) => a?.connector === slug);
    const live = mine.filter((a) => !a.disabled)
      .sort((a, b) => (ACCOUNT_RANK[a.status] ?? 9) - (ACCOUNT_RANK[b.status] ?? 9) || String(a.alias || a.label).localeCompare(String(b.alias || b.label)));
    const orgBlocked = policy ? !policyAllows(effective, slug) : false;
    const connected = Boolean(row?.connected) || live.some((a) => a.status === 'active');
    return {
      slug,
      name: String(info?.name || slug),
      description: String(info?.description || ''),
      category: String(info?.category || ''),
      logoUrl: typeof info?.logo_url === 'string' && info.logo_url ? info.logo_url : null,
      enabled: row ? Boolean(row.enabled) : null,
      connected,
      connectionStatus: row?.connection_status ?? null,
      statusReason: row?.status_reason ?? null,
      gatewayDisabledTools: Array.isArray(row?.gateway_disabled_tools) ? [...row.gateway_disabled_tools] : [],
      accounts: live,
      retired: mine.length - live.length,
      orgBlocked,
      section: live.length || connected ? 'connected' : 'available',
    };
  };
  for (const info of rows) {
    const slug = String(info?.slug || '');
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    apps.push(build(slug, info));
  }
  // Apps the account uses that the catalog no longer lists still show (named by their slug).
  for (const slug of [...listRows.keys(), ...accountRows.map((a) => a?.connector)]) {
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const app = build(slug, null);
    if (app.section === 'connected') apps.push(app);
  }
  return {
    available: list ? list.available !== false : null,
    apps,
    memberRevision: member?.revision || null,
    hasMember: Boolean(member),
    effective,
  };
}

/** The card/inspector status of an app: { key, tone, count, pulse }. */
export function appStatus(app) {
  const accounts = Array.isArray(app?.accounts) ? app.accounts : [];
  const active = accounts.filter((a) => a.status === 'active').length;
  if (accounts.some((a) => a.status === 'pending')) return { key: 'signingIn', tone: 'accent', count: 0, pulse: true };
  if (active) {
    const attention = accounts.some((a) => a.status === 'expired' || a.status === 'failed');
    return { key: attention ? 'attention' : 'accounts', tone: attention ? 'warn' : 'ok', count: active, pulse: false };
  }
  if (accounts.some((a) => a.status === 'expired')) return { key: 'signInAgain', tone: 'warn', count: 0, pulse: false };
  if (accounts.length) return { key: 'failed', tone: 'danger', count: 0, pulse: false };
  if (app?.connected) return { key: 'connected', tone: 'ok', count: 0, pulse: false };
  return { key: 'notConnected', tone: 'neutral', count: 0, pulse: false };
}

/** Tool rows grouped by facet, with on/locked state from the policy. */
export function toolGroups(tools, { orgDisabled = [], effectiveDisabled = [] } = {}) {
  const org = new Set(orgDisabled);
  const off = new Set(effectiveDisabled);
  const groups = new Map(FACETS.map((facet) => [facet, []]));
  for (const tool of Array.isArray(tools) ? tools : []) {
    if (!tool?.slug) continue;
    const facet = FACETS.includes(tool.facet) ? tool.facet : 'unclassified';
    groups.get(facet).push({
      slug: tool.slug,
      name: String(tool.name || tool.slug),
      description: String(tool.description || ''),
      on: !off.has(tool.slug) && !org.has(tool.slug),
      locked: org.has(tool.slug),
      deprecated: Boolean(tool.deprecated),
      noAuth: Boolean(tool.no_auth),
    });
  }
  return FACETS.map((facet) => {
    const list = groups.get(facet);
    return { facet, tools: list, on: list.filter((tool) => tool.on).length, total: list.length };
  }).filter((group) => group.total > 0);
}

/** Apps matching a search (every word in name, description or category) and a category ('' or 'all' = any). */
export function filterApps(apps, { query = '', category = '' } = {}) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  return (Array.isArray(apps) ? apps : []).filter((app) => {
    if (category && category !== 'all' && app.category !== category) return false;
    if (!words.length) return true;
    const hay = `${app.name} ${app.description} ${app.category} ${app.slug}`.toLowerCase();
    return words.every((word) => hay.includes(word));
  });
}

/** The sorted, distinct categories of an app list. */
export function categories(apps) {
  return [...new Set((Array.isArray(apps) ? apps : []).map((app) => app.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/**
 * How the image tile should load a logo: https → { src } (native proxy, image hosts only); an address on the gateway
 * listener (the mock's own logos) → { path, query } through the ticketed REST client; anything else → {} (monogram).
 */
export function logoSource(url, isListener = isStudioListenerUrl) {
  if (typeof url !== 'string' || !url) return {};
  let parsed;
  try { parsed = new URL(url); } catch { return {}; }
  if (parsed.protocol === 'https:') return { src: parsed.href };
  if (parsed.protocol === 'http:' && isListener(parsed.href)) {
    const query = Object.fromEntries(parsed.searchParams.entries());
    return { path: parsed.pathname, ...(Object.keys(query).length ? { query } : {}) };
  }
  return {};
}

/** A connector refusal's reason (data.reason) or '' (HermesError.reason). */
export function reasonOf(error) {
  return String(error?.reason || error?.detail?.reason || '');
}

/** Whether a valid account name. */
export function validAlias(text) {
  return ALIAS_RE.test(String(text || ''));
}

// ---------------------------------------------------------------------------------------------------------------
// The tab

const OWNER = Object.freeze({ type: 'account' });

export async function mountApps(root, ctx) {
  const { kit, api, t, fmt } = ctx;
  const h = kit.h;
  const frame = ctx.frame;
  const state = {
    model: null,
    loaded: false,
    errors: [],
    banners: [],
    query: '',
    category: 'all',
    selected: null,
    visible: false,
    stale: false,
    loadToken: 0,
    tools: new Map(), // slug → { state: 'loading'|'ok'|'error', data, error }
    gate: 'open',      // open | closed | needs-auth | error
    readOnlySkipped: [],
  };
  let resolveReady;
  let ready = new Promise((resolve) => { resolveReady = resolve; });
  const markReady = () => { resolveReady?.(); };
  const cards = new Map();
  const listenerLogos = new Map(); // listener path → { promise, url }
  const agent = () => ctx.scope.get();
  const blockedByReadOnly = () => ctx.readOnly && ctx.readOnlyTier !== 'B2';
  const readOnlyWrites = () => ctx.readOnly;

  const body = h('div', { class: 'hs-conn-apps' });
  root.append(body);

  // Toolbar (set into the frame on show)
  const search = kit.searchField({ placeholder: t('searchApps'), onInput: (text) => { state.query = text; render(); } });
  const categoryPopup = kit.popup({ label: t('categoryLabel'), prefix: `${t('categoryLabel')}:`, items: [{ id: 'all', title: t('categoryAll') }], value: 'all',
    onChange: (id) => { state.category = id; render(); } });

  function setChrome() {
    if (!state.visible) return;
    if (blockedByReadOnly()) {
      frame.setToolbar([]);
      frame.setPrimary(null);
    } else {
      frame.setToolbar(state.model ? [search, categoryPopup] : []);
      frame.setPrimary({ label: t('primaryConnect'), icon: 'plus', onClick: () => openConnectPicker() });
      if (!state.model && state.loaded) frame.primary?.setDisabled(true, state.gate === 'closed' ? t('gateClosedTitle') : t('needsAuthTitle'));
    }
    frame.setSubtitle(subtitleText());
  }

  function subtitleText() {
    if (!state.model) return t('subtitle');
    const apps = state.model.apps;
    return t('appsSubtitle', { count: apps.length, connected: fmt.num(apps.filter((app) => app.section === 'connected').length) });
  }

  // ---------- loading ----------
  function load(opts = {}) {
    const run = loadNow(opts);
    state.inflight = run;
    return run;
  }

  async function loadNow({ quiet = false } = {}) {
    const token = ++state.loadToken;
    state.stale = false;
    if (blockedByReadOnly()) {
      state.readOnlySkipped = ['connectors.catalog', 'connectors.list', 'connectors.accounts', 'connectors.policy.get'];
      body.replaceChildren(kit.readOnlyState({ tier: 'B2', host: PORTAL_HOST, what: 'outbound' }));
      state.loaded = true;
      setChrome();
      markReady();
      return;
    }
    const signal = ctx.signal;
    const profile = agent();
    if (!state.model && !quiet) body.replaceChildren(kit.skeleton({ kind: 'cards', count: 6 }));
    else frame.setFreshness('updating');
    const opts = { profile, signal };
    const results = await Promise.allSettled([
      api.rpc('connectors.catalog', {}, opts),
      api.rpc('connectors.list', { owner: OWNER }, opts),
      api.rpc('connectors.accounts', {}, opts),
      api.rpc('connectors.policy.get', {}, opts),
    ]);
    if (token !== state.loadToken) return;
    if (results.some((r) => r.status === 'rejected' && isAbort(r.reason))) {
      // ctx.signal is renewed on a show after a hide: a load cut off that way runs again; one cut off by a hide waits.
      if (!ctx.signal.aborted && state.visible) return loadNow({ quiet });
      state.stale = true; markReady(); return;
    }
    const [catalog, list, accounts, policy] = results.map((r) => (r.status === 'fulfilled' ? r.value : null));
    const errorsOf = results.map((r) => (r.status === 'rejected' ? r.reason : null));
    state.errors = errorsOf.filter(Boolean).map((e) => `${e.kind}:${reasonOf(e) || e.code || ''}`);
    state.banners = [];
    const gateClosed = list?.available === false || errorsOf.some((e) => e && Number(e.code) === 4031);
    const needsAuth = errorsOf.some((e) => e && Number(e.code) === 4032);
    if (gateClosed) {
      state.gate = 'closed';
      state.model = null;
      body.replaceChildren(kit.emptyState({ icon: 'slash-circle', title: t('gateClosedTitle'), message: t('gateClosedText', { agent: profile }) }));
    } else if (!catalog) {
      state.gate = needsAuth ? 'needs-auth' : 'error';
      state.model = null;
      body.replaceChildren(needsAuth
        ? kit.emptyState({ icon: 'person', title: t('needsAuthTitle'), message: t('needsAuthText'), actions: [{ label: ctx.common('retry'), icon: 'refresh', onClick: () => load() }] })
        : kit.errorState({ error: errorsOf[0], onRetry: () => load() }));
    } else {
      state.gate = needsAuth ? 'needs-auth' : 'open';
      if (needsAuth) state.banners.push({ tone: 'warn', text: t('needsAuthBanner') });
      if (!list && errorsOf[1] && Number(errorsOf[1].code) !== 4032) state.banners.push({ tone: 'warn', text: t('listUnavailableBanner') });
      if (!accounts && errorsOf[2] && Number(errorsOf[2].code) !== 4032) state.banners.push({ tone: 'warn', text: t('accountsUnavailableBanner') });
      const policyError = errorsOf[3];
      if (policyError && reasonOf(policyError) === 'ORG_REQUIRED') state.banners.push({ tone: 'info', text: t('orgRequiredBanner') });
      else if (policyError && Number(policyError.code) !== 4032) state.banners.push({ tone: 'warn', text: t('policyUnavailableBanner') });
      state.model = mergeApps({ catalog, list, accounts, policy });
      state.model.policy = policy;
      state.model.policyKnown = Boolean(policy);
      if (policy && !state.model.hasMember) state.banners.push({ tone: 'info', text: t('noMemberBanner') });
      categoryPopup.setItems([{ id: 'all', title: t('categoryAll') }, { separator: true }, ...categories(state.model.apps).map((name) => ({ id: name, title: name }))]);
      if (state.category !== 'all' && !categories(state.model.apps).includes(state.category)) { state.category = 'all'; categoryPopup.set('all'); }
      render();
    }
    state.loaded = true;
    frame.setFreshness(new Date());
    setChrome();
    markReady();
    if (state.selected && state.model) openInspector(state.selected, { keepTools: true });
    else if (state.selected && !state.model) ctx.inspector.close();
  }

  // Refresh only list/accounts/policy after a write (the catalog rarely moves).
  async function refreshQuiet() {
    if (!state.model || blockedByReadOnly()) return load();
    const token = ++state.loadToken;
    const profile = agent();
    const opts = { profile, signal: ctx.signal };
    const results = await Promise.allSettled([
      api.rpc('connectors.list', { owner: OWNER }, opts),
      api.rpc('connectors.accounts', {}, opts),
      api.rpc('connectors.policy.get', {}, opts),
    ]);
    if (token !== state.loadToken || !state.model) return;
    if (results.some((r) => r.status === 'rejected' && isAbort(r.reason))) {
      if (!ctx.signal.aborted && state.visible) return refreshQuiet();
      state.stale = true; return;
    }
    const [list, accounts, policy] = results.map((r) => (r.status === 'fulfilled' ? r.value : null));
    const catalog = { connectors: state.model.apps.map((app) => ({ slug: app.slug, name: app.name, description: app.description, category: app.category, logo_url: app.logoUrl })) };
    const keepPolicy = policy || state.model.policy;
    const next = mergeApps({ catalog, list: list || null, accounts: accounts || { accounts: state.model.apps.flatMap((app) => app.accounts) }, policy: keepPolicy });
    next.policy = keepPolicy;
    next.policyKnown = Boolean(keepPolicy);
    state.model = next;
    render();
    frame.setFreshness(new Date());
    setChrome();
    if (state.selected) openInspector(state.selected, { keepTools: true });
  }

  // ---------- rendering ----------
  function statusNode(app) {
    const status = appStatus(app);
    const label = status.key === 'accounts' ? t('statusAccounts', { count: status.count })
      : status.key === 'attention' ? t('statusAttention')
        : t(`status${status.key[0].toUpperCase()}${status.key.slice(1)}`);
    return kit.statusDot({ tone: status.tone, pulse: status.pulse, label });
  }

  function appTile(app, size) {
    const source = logoSource(app.logoUrl);
    const base = { name: app.name, id: app.slug, size, alt: t('logoAlt', { app: app.name }) };
    if (!source.path) return kit.imageTile({ ...source, ...base }).el;
    // The read-only guard only passes listed routes; a listener image path (the mock's logos) is not one.
    if (ctx.readOnly) return kit.imageTile(base).el;
    // A logo on the gateway listener (the mock's) is fetched once per page life, then reused as a blob: URL, so a
    // re-render never fetches it again. The monogram shows until it arrives.
    const key = `${source.path}?${new URLSearchParams(source.query || {}).toString()}`;
    const cached = listenerLogos.get(key);
    if (cached?.url) return kit.imageTile({ src: cached.url, ...base }).el;
    const holder = h('span', { class: 'hs-conn-logo' }, kit.imageTile(base).el);
    if (!cached) {
      const entry = { promise: api.imageURL(source.path, { query: source.query, profile: agent() }).then((url) => { entry.url = url; return url; }, () => null) };
      listenerLogos.set(key, entry);
    }
    listenerLogos.get(key).promise.then((url) => { if (url) holder.replaceChildren(kit.imageTile({ src: url, ...base }).el); });
    return holder;
  }

  function appBadges(app) {
    const out = [];
    if (app.orgBlocked) out.push(kit.badge({ text: t('blockedByOrg'), tone: 'danger' }));
    else if (app.enabled === false && state.model?.policyKnown !== false) out.push(kit.badge({ text: t('offForAgent', { agent: agent() }), tone: 'neutral' }));
    return out;
  }

  function appCard(app) {
    const available = app.section === 'available';
    const connect = available ? kit.button({ label: t('connectButton'), size: 'small', onClick: () => connectApp(app) }) : null;
    if (connect && readOnlyWrites()) kit.disableForReadOnly(connect);
    else if (connect && app.orgBlocked) connect.setDisabled(true, t('orgBlockedSwitch'));
    const handle = kit.card({
      id: app.slug,
      media: appTile(app, 36),
      title: app.name,
      byline: app.category,
      badges: appBadges(app),
      body: available ? app.description : (app.accounts.map((a) => a.alias || a.label).filter(Boolean).join(' · ') || app.description),
      footer: statusNode(app),
      accessory: connect,
      selected: state.selected === app.slug,
      onOpen: () => openInspector(app.slug),
    });
    handle.el.classList.add('hs-conn-app-card');
    cards.set(app.slug, handle);
    return handle;
  }

  function render() {
    if (!state.model) return;
    cards.clear();
    const shown = filterApps(state.model.apps, { query: state.query, category: state.category });
    const connected = shown.filter((app) => app.section === 'connected');
    const available = shown.filter((app) => app.section === 'available');
    const nodes = [];
    for (const banner of state.banners) nodes.push(kit.infoCallout({ tone: banner.tone, text: banner.text }));
    nodes.push(kit.infoCallout({ tone: 'neutral', icon: 'info', text: t('appsIntro') }));
    const filtering = Boolean(state.query.trim()) || state.category !== 'all';
    if (filtering && !shown.length) {
      nodes.push(kit.emptyState({ icon: 'search', title: state.query.trim() ? t('noMatch', { query: state.query.trim() }) : t('noMatchCategory'),
        actions: [{ label: t('clearFilters'), onClick: () => { search.clear(); state.category = 'all'; categoryPopup.set('all'); render(); } }] }));
    } else {
      nodes.push(h('div', { class: 'hs-conn-section-caption' }, h('span', { text: t('groupConnected') }), h('span', { class: 'hs-conn-count', text: fmt.num(connected.length) })));
      if (connected.length) nodes.push(kit.cardGrid({ minWidth: 232, items: connected, renderItem: appCard }).el);
      else if (!filtering) {
        const empty = kit.emptyState({ icon: 'connections', title: t('connectedEmptyTitle'), message: t('connectedEmptyText'),
          actions: [{ label: t('primaryConnect'), kind: 'primary', icon: 'plus', onClick: () => openConnectPicker() }] });
        empty.classList.add('hs-conn-inline-empty');
        if (readOnlyWrites()) empty.querySelectorAll('button').forEach((btn) => kit.disableForReadOnly(btn));
        nodes.push(empty);
      } else nodes.push(h('p', { class: 'hs-conn-none', text: t('noMatchCategory') }));
      if (available.length) {
        nodes.push(h('div', { class: 'hs-conn-section-caption' }, h('span', { text: t('groupAvailable') }), h('span', { class: 'hs-conn-count', text: fmt.num(available.length) })));
        nodes.push(kit.cardGrid({ minWidth: 232, items: available, renderItem: appCard }).el);
      }
    }
    body.replaceChildren(...nodes);
  }

  function selectCard(slug) {
    for (const [id, handle] of cards) handle.setSelected(id === slug);
  }

  // ---------- inspector ----------
  function findApp(slug) {
    return state.model?.apps.find((app) => app.slug === slug) || null;
  }

  function accountTitle(account) {
    return account.alias ? `${account.alias} · ${account.label}` : String(account.label || account.connection_id);
  }

  function accountBadge(account) {
    const tone = account.status === 'active' ? 'ok' : account.status === 'pending' ? 'accent' : account.status === 'expired' ? 'warn' : 'danger';
    const key = { active: 'accountActive', pending: 'accountPending', expired: 'accountExpired', failed: 'accountFailed', revoked: 'accountRevoked', inactive: 'accountInactive' }[account.status] || 'accountInactive';
    return kit.badge({ text: t(key), tone });
  }

  function accountMenu(app, account) {
    const items = [{ id: 'rename', title: t('renameAccount') }];
    if (account.status === 'expired' || account.status === 'failed' || account.status === 'revoked' || account.status === 'inactive') items.push({ id: 'reconnect', title: t('reconnectAccount') });
    items.push({ separator: true }, { id: 'disconnect', title: t('disconnectAccount') });
    if (readOnlyWrites()) return items.map((item) => (item.separator ? item : { ...item, enabled: false }));
    return items;
  }

  async function runAccountAction(app, account, id) {
    if (id === 'rename') return renameAccount(app, account);
    if (id === 'disconnect') return disconnectAccount(app, account);
    if (id === 'reconnect') return connectApp(app, { reconnect: true, connectionId: account.connection_id });
    return null;
  }

  function agentSwitch(app) {
    const model = state.model;
    const toggle = kit.toggle({
      checked: app.orgBlocked ? false : app.enabled !== false,
      label: t('availableTo', { agent: agent() }),
      onChange: async (next) => {
        try {
          await api.rpc('connectors.policy.set', { change: { type: 'connector', connector: app.slug, enabled: next }, expected_revision: model.memberRevision }, { profile: agent() });
        } catch (error) {
          if (await handlePolicyConflict(error)) throw Object.assign(new Error('conflict'), { kind: 'aborted' });
          throw error;
        }
        app.enabled = next;
        void refreshQuiet();
      },
    });
    if (readOnlyWrites()) kit.disableForReadOnly(toggle);
    else if (app.orgBlocked) toggle.setDisabled(true, t('orgBlockedSwitch'));
    else if (state.gate === 'needs-auth' || !model.policyKnown) toggle.setDisabled(true, state.gate === 'needs-auth' ? t('needsAuthSwitch') : t('policyUnavailableBanner'));
    else if (!model.hasMember) toggle.setDisabled(true, t('rulesReadOnly'));
    return toggle;
  }

  async function handlePolicyConflict(error) {
    if (!(error?.kind === 'conflict' && reasonOf(error) === 'POLICY_CONFLICT')) return false;
    kit.toast({ kind: 'warning', title: t('policyConflictTitle'), detail: t('policyConflictText') });
    await refreshQuiet();
    return true;
  }

  function toolsSection(app) {
    const wrap = h('div', { class: 'hs-conn-tools' });
    const entry = state.tools.get(app.slug);
    const caption = h('div', { class: 'hs-conn-insp-caption' }, h('span', { text: t('toolsTitle') }), h('span', { class: 'hs-conn-insp-caption-note', text: t('toolsCaption') }));
    wrap.append(caption);
    if (app.section !== 'connected') { wrap.append(h('p', { class: 'hs-conn-none', text: t('toolsNotConnected', { app: app.name }) })); return wrap; }
    if (!entry || entry.state === 'loading') { wrap.append(h('p', { class: 'hs-conn-none' }, kit.spinner({ size: 12 }), ` ${t('toolsLoading')}`)); return wrap; }
    if (entry.state === 'error') {
      wrap.append(kit.infoCallout({ tone: 'warn', text: `${t('toolsFailed')} ${entry.error?.message || ''}`.trim(), action: { label: ctx.common('retry'), onClick: () => loadTools(app.slug, { force: true }) } }));
      return wrap;
    }
    const data = entry.data || {};
    if (data.stale) wrap.append(h('p', { class: 'hs-conn-note', text: t('toolsStale', { time: fmt.relTime(data.fetched_at) }) }));
    const policy = state.model.policy;
    const groups = toolGroups(data.tools, { orgDisabled: orgDisabledTools(policy, app.slug), effectiveDisabled: app.gatewayDisabledTools });
    if (!groups.length) { wrap.append(h('p', { class: 'hs-conn-none', text: t('toolsNone') })); return wrap; }
    for (const group of groups) {
      let groupHandle = null;
      const recount = () => groupHandle?.setFooter(t('facetCount', { on: fmt.num(group.tools.filter((item) => item.on).length), total: fmt.num(group.total) }));
      const rows = group.tools.map((tool) => {
        const toggle = kit.toggle({
          checked: tool.on,
          label: tool.name,
          onChange: async (next) => {
            const current = memberDisabledTools(state.model.policy, app.slug);
            const disabled = nextDisabledTools(current, tool.slug, next);
            let result;
            try {
              result = await api.rpc('connectors.policy.set', { change: { type: 'tools', connector: app.slug, disabled_tools: disabled }, expected_revision: state.model.memberRevision }, { profile: agent() });
            } catch (error) {
              if (await handlePolicyConflict(error)) throw Object.assign(new Error('conflict'), { kind: 'aborted' });
              throw error;
            }
            const member = memberLayer(state.model.policy);
            if (member) {
              member.revision = result?.revision || member.revision;
              member.body = member.body || {};
              member.body.tools = { ...(member.body.tools || {}), [app.slug]: disabled };
              if (!disabled.length) delete member.body.tools[app.slug];
            }
            state.model.memberRevision = result?.revision || state.model.memberRevision;
            if (result?.effective) state.model.policy.effective = result.effective;
            const eff = result?.effective?.tools?.[app.slug];
            app.gatewayDisabledTools = Array.isArray(eff) ? [...eff] : nextDisabledTools(app.gatewayDisabledTools, tool.slug, next);
            tool.on = next;
            recount();
          },
        });
        if (readOnlyWrites()) kit.disableForReadOnly(toggle);
        else if (tool.locked) toggle.setDisabled(true, t('toolOffByOrg'));
        else if (!state.model.hasMember) toggle.setDisabled(true, t('rulesReadOnly'));
        const flags = [tool.deprecated ? t('toolDeprecated') : '', tool.noAuth ? t('toolNoAuth') : '', tool.locked ? t('toolOffByOrg') : ''].filter(Boolean).join(' · ');
        return kit.row({ id: tool.slug, title: tool.name, subtitle: flags || tool.description, accessory: toggle });
      });
      groupHandle = kit.insetGroup({ title: t(`facet${group.facet[0].toUpperCase()}${group.facet.slice(1)}`), count: null, footer: t('facetCount', { on: fmt.num(group.on), total: fmt.num(group.total) }), rows });
      wrap.append(groupHandle.el);
    }
    return wrap;
  }

  async function loadTools(slug, { force = false } = {}) {
    const existing = state.tools.get(slug);
    if (existing && !force && existing.state !== 'error') return;
    state.tools.set(slug, { state: 'loading' });
    if (state.selected === slug) openInspector(slug, { keepTools: true });
    try {
      const data = await api.rpc('connectors.tools', { slug, refresh: false }, { profile: agent() });
      state.tools.set(slug, { state: 'ok', data });
    } catch (error) {
      if (isAbort(error)) { state.tools.delete(slug); return; }
      state.tools.set(slug, { state: 'error', error });
    }
    if (state.selected === slug) openInspector(slug, { keepTools: true });
  }

  function openInspector(slug, { keepTools = false } = {}) {
    const app = findApp(slug);
    if (!app) { if (state.selected === slug) { state.selected = null; ctx.inspector.close(); } return; }
    state.selected = slug;
    selectCard(slug);
    const status = statusNode(app);
    const head = h('div', { class: 'hs-conn-insp-head' }, appTile(app, 44),
      h('div', { class: 'hs-conn-insp-titles' }, h('strong', { text: app.name }), h('div', { class: 'hs-conn-insp-sub' }, app.category ? h('span', { text: app.category }) : null, status)));
    const desc = app.description ? h('p', { class: 'hs-conn-insp-desc', text: app.description }) : null;
    const actionButton = kit.button({
      label: app.accounts.length ? t('addAccount') : t('connectApp', { app: app.name }),
      kind: app.accounts.length ? 'secondary' : 'primary',
      icon: 'plus',
      onClick: () => (app.accounts.length ? addAccount(app) : connectApp(app)),
    });
    if (readOnlyWrites()) kit.disableForReadOnly(actionButton);
    else if (app.orgBlocked) actionButton.setDisabled(true, t('orgBlockedSwitch'));
    const accountRows = app.accounts.map((account) => {
      const more = kit.button({ icon: 'more', size: 'small', ariaLabel: t('accountActions', { account: accountTitle(account) }), title: t('accountActions', { account: accountTitle(account) }) });
      more.el.addEventListener('click', async () => {
        const choice = await kit.showMenu(accountMenu(app, account), more.el);
        if (choice) await runAccountAction(app, account, choice);
      });
      return kit.row({ id: account.connection_id, leading: 'person', title: account.alias || account.label, subtitle: account.alias ? account.label : (account.status_reason || ''), meta: accountBadge(account), accessory: more, menu: () => accountMenu(app, account).map((item) => (item.separator ? item : { ...item, onSelect: (id) => runAccountAction(app, account, id) })) });
    });
    const accountsGroup = kit.insetGroup({
      title: t('accounts'),
      count: app.accounts.length || null,
      footer: app.retired ? t('retiredNote', { count: app.retired }) : (app.accounts.length ? '' : t('noAccounts')),
      rows: accountRows,
    });
    const switchGroup = kit.insetGroup({ rows: [kit.row({ leading: 'person', title: t('availableTo', { agent: agent() }), accessory: agentSwitch(app) })], footer: app.orgBlocked ? t('orgBlockedSwitch') : t('availableToHelp', { agent: agent() }) });
    const node = h('div', { class: 'hs-conn-insp' }, head, desc, h('div', { class: 'hs-conn-insp-actions' }, actionButton.el), switchGroup.el, accountsGroup.el, toolsSection(app));
    ctx.inspector.open(node, { title: app.name, onClose: () => { state.selected = null; selectCard(null); } });
    if (app.section === 'connected' && !keepTools) void loadTools(app.slug);
    else if (app.section === 'connected' && !state.tools.has(app.slug)) void loadTools(app.slug);
  }

  // ---------- actions ----------
  function connectApp(app, { reconnect = false, connectionId = null, alias = null, reply = null } = {}) {
    if (readOnlyWrites()) return null;
    const params = { connectors: [app.slug], ...(reconnect ? { reconnect: true } : {}), ...(connectionId ? { connection_id: connectionId } : {}), ...(alias ? { alias } : {}) };
    return openConnectFlow(ctx, { app: { slug: app.slug, name: app.name }, params, reply, onSettled: () => { void refreshQuiet(); } });
  }

  function addAccount(app) {
    const input = kit.textInput({ placeholder: 'work' });
    const field = kit.field({ label: t('addAccountLabel'), help: t('aliasHelp'), control: input });
    const sheet = kit.sheet({
      title: t('addAccountTitle', { app: app.name }),
      size: 'small',
      body: field.el,
      actions: [{ id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' }, { id: 'next', label: t('addAccountNext'), kind: 'primary' }],
      onAction: async (id) => {
        if (id !== 'next') return true;
        const alias = input.value.trim();
        if (!validAlias(alias)) { field.setError(t('aliasInvalid')); return false; }
        field.setError(null);
        try {
          const reply = await startConnect(ctx, { connectors: [app.slug], alias });
          connectApp(app, { alias, reply });
          return true;
        } catch (error) {
          if (isConnectorError(error, 'ALIAS_TAKEN')) { field.setError(t('aliasTaken')); return false; }
          if (reasonOf(error) === 'INVALID_PARAMS') { field.setError(t('aliasInvalid')); return false; }
          throw error;
        }
      },
    });
    return sheet;
  }

  function renameAccount(app, account) {
    const input = kit.textInput({ value: account.alias || '', placeholder: 'work' });
    const field = kit.field({ label: t('aliasLabel'), help: t('aliasHelp'), control: input });
    return kit.sheet({
      title: t('renameTitle'),
      subtitle: `${app.name} · ${account.label}`,
      size: 'small',
      body: field.el,
      actions: [{ id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' }, { id: 'save', label: t('renameSave'), kind: 'primary' }],
      onAction: async (id) => {
        if (id !== 'save') return true;
        const alias = input.value.trim();
        if (!validAlias(alias)) { field.setError(t('aliasInvalid')); return false; }
        if (alias === account.alias) return true;
        const previous = account.alias;
        account.alias = alias; // optimistic
        render();
        if (state.selected === app.slug) openInspector(app.slug, { keepTools: true });
        try {
          await api.rpc('connectors.accounts.rename', { connection_id: account.connection_id, alias }, { profile: agent() });
        } catch (error) {
          account.alias = previous;
          render();
          if (state.selected === app.slug) openInspector(app.slug, { keepTools: true });
          if (isConnectorError(error, 'ALIAS_TAKEN')) { field.setError(t('aliasTaken')); return false; }
          if (error?.kind === 'not_found') { kit.toast({ kind: 'error', title: kit.errorTitle(error), detail: error.message }); void refreshQuiet(); return true; }
          throw error;
        }
        kit.toast({ kind: 'success', title: t('renamedToast', { alias }) });
        void refreshQuiet();
        return true;
      },
    });
  }

  async function disconnectAccount(app, account) {
    const name = account.alias ? `${account.alias} (${account.label})` : account.label;
    const ok = await kit.confirm({
      title: t('disconnectTitle', { account: name, app: app.name }),
      message: t('disconnectMessage', { app: app.name }),
      bullets: [t('disconnectBullet')],
      scope: t('disconnectScope'),
      scopeIcon: 'agents',
      confirmLabel: t('disconnectConfirm'),
    });
    if (!ok) return;
    try {
      await api.rpc('connectors.accounts.remove', { connection_id: account.connection_id }, { profile: agent() });
      kit.toast({ kind: 'success', title: t('disconnectedToast', { account: name }) });
    } catch (error) {
      if (!isAbort(error)) kit.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
    }
    await refreshQuiet();
  }

  function openConnectPicker() {
    if (!state.model || readOnlyWrites()) return null;
    const candidates = state.model.apps.filter((app) => !app.orgBlocked).sort((a, b) => Number(a.section === 'connected') - Number(b.section === 'connected') || a.name.localeCompare(b.name));
    let sheet = null;
    const rows = candidates.map((app) => {
      const button = kit.button({ label: app.section === 'connected' ? t('addAccount') : t('connectButton'), size: 'small', kind: app.section === 'connected' ? 'secondary' : 'primary',
        onClick: () => { sheet?.close(null); if (app.section === 'connected') addAccount(app); else connectApp(app); } });
      return kit.row({ id: app.slug, leading: appTile(app, 28), title: app.name, subtitle: app.category, meta: app.section === 'connected' ? statusNode(app) : '', accessory: button });
    });
    sheet = kit.sheet({ title: t('connectPickerTitle'), subtitle: t('appsIntro'), size: 'medium', body: kit.insetGroup({ rows }).el, actions: [{ id: 'cancel', label: ctx.common('close'), kind: 'cancel' }] });
    return sheet;
  }

  // ---------- events ----------
  let settleTimer = 0;
  ctx.events.on('connection.update', (event) => {
    const payload = event?.payload || {};
    if (payload.owner?.type !== 'account' || !(payload.settled || payload.settled_at)) return;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { if (state.visible) void refreshQuiet(); else state.stale = true; }, 600);
  });
  const offScope = ctx.scope.onChange(() => {
    state.tools.clear();
    if (state.visible) { state.selected = null; ctx.inspector.close(); void load(); } else state.stale = true;
  });

  return {
    async show({ params = {} } = {}) {
      state.visible = true;
      setChrome();
      // A load started before this show may have been aborted (ctx.signal is renewed on a show after a hide).
      if (state.inflight) { try { await state.inflight; } catch { /* handled in load */ } }
      if (!state.loaded || state.stale || blockedByReadOnly() || !state.model) {
        ready = new Promise((resolve) => { resolveReady = resolve; });
        await load();
      }
      if (params.id && state.model) openInspector(String(params.id));
      if (params.connect && state.model) { const app = findApp(String(params.connect)); if (app) connectApp(app); }
    },
    hide() {
      state.visible = false;
      if (state.selected) ctx.inspector.close();
    },
    async refresh() {
      state.tools.clear();
      await load();
    },
    get ready() { return ready; },
    debugState() {
      const apps = state.model?.apps || [];
      return {
        tab: 'apps', loaded: state.loaded, gate: state.gate, selected: state.selected,
        counts: { apps: apps.length, connected: apps.filter((a) => a.section === 'connected').length, accounts: apps.reduce((n, a) => n + a.accounts.length, 0), banners: state.banners.length },
        errors: state.errors, readOnlySkipped: state.readOnlySkipped, query: state.query, category: state.category,
      };
    },
    unmount() { offScope(); clearTimeout(settleTimer); body.remove(); },
  };

  function isAbort(error) {
    return Boolean(error) && (error.name === 'AbortError' || error.kind === 'aborted');
  }
}
