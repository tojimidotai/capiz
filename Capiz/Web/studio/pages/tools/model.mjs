// Capiz › Tools: pure logic (no DOM, no network). Hidden names, grouping, the "N of M ready" count, search and
// filters for the toolset list; provider, key, backend and Computer Use helpers; read-only tier checks. Node tests:
// tests/stage2/tools/tests/model.test.mjs. Shapes: analysis/stage2/skills-tools.md §4-5 (Hermes 1.0.7,
// HA/hermes_cli/web_routers/tools.py 53-785).

/** The built-in toolset keys Hermes offers as switches (HA/tools/toolsets.py 697-723). Anything else is a plugin's. */
export const BUILTIN = Object.freeze([
  'web', 'browser', 'terminal', 'file', 'code_execution', 'vision', 'video', 'image_gen', 'video_gen', 'x_search', 'tts',
  'stt', 'skills', 'todo', 'kanban', 'memory', 'context_engine', 'session_search', 'connections', 'clarify', 'delegation',
  'cronjob', 'discord', 'discord_admin', 'computer_use',
]);

/**
 * Names the list never shows: the Discord adapter's own sets, the context engine's runtime set, and plugin sets that
 * other screens manage (the model panel lives with the agent's model; the bridge with its chat app). Same rule as
 * Desktop's client list (skills-tools §4.1).
 */
export const HIDDEN = Object.freeze(['discord', 'discord_admin', 'yuanbao', 'context_engine', 'moa']);

/** Groups in display order; each lists its members in display order. Unknown names go to "more" (skills-tools §4.1). */
export const GROUPS = Object.freeze([
  Object.freeze({ id: 'work', names: Object.freeze(['browser', 'computer_use', 'web', 'terminal', 'file', 'code_execution', 'cronjob', 'kanban', 'delegation', 'todo', 'clarify']) }),
  Object.freeze({ id: 'create', names: Object.freeze(['vision', 'video', 'stt', 'tts', 'image_gen', 'video_gen']) }),
  Object.freeze({ id: 'recall', names: Object.freeze(['memory', 'session_search', 'skills']) }),
  Object.freeze({ id: 'connect', names: Object.freeze(['connections', 'a2a', 'homeassistant', 'x_search', 'messaging', 'spotify']) }),
  Object.freeze({ id: 'more', names: Object.freeze([]) }),
]);

/** Toolsets with an image or video model catalog (HA/hermes_cli/web_routers/tools.py 160-190). */
export const MODEL_TOOLSETS = Object.freeze(['image_gen', 'video_gen']);

/** A line glyph per toolset (shared icons.mjs names or this page's 'tools:*' glyphs). */
const GLYPHS = {
  web: 'globe', browser: 'tools:browser', terminal: 'terminal', file: 'file', code_execution: 'bolt', vision: 'eye',
  video: 'tools:film', image_gen: 'image', video_gen: 'tools:film', x_search: 'search', tts: 'tools:speaker',
  stt: 'tools:mic', skills: 'skills', todo: 'list', kanban: 'kanban', memory: 'memory', session_search: 'search',
  connections: 'connections', clarify: 'tools:question', delegation: 'agents', cronjob: 'routines', computer_use: 'tools:cursor',
  homeassistant: 'plug', a2a: 'agents', messaging: 'message', spotify: 'play',
};

export function glyphFor(name) {
  return GLYPHS[String(name || '')] || (isPlugin(name) ? 'puzzle' : 'tools');
}

export function isBuiltin(name) {
  return BUILTIN.includes(String(name || ''));
}

export function isPlugin(name) {
  return !isBuiltin(name);
}

export function isHidden(name) {
  return HIDDEN.includes(String(name || ''));
}

/** Drop a leading emoji token the way Hermes' GUI labels do (HA/hermes_cli/tools_config.py 70-79); older builds sent it. */
export function cleanLabel(label, fallback = '') {
  const text = String(label || '').trim();
  const parts = text.split(/\s+/);
  if (parts.length > 1 && !/[A-Za-z0-9]/.test(parts[0])) return parts.slice(1).join(' ').trim();
  return text || String(fallback || '');
}

/** One /api/tools/toolsets row, defensively (Hermes sends exactly these keys; older builds may miss some). */
export function normaliseToolset(row) {
  const r = row && typeof row === 'object' ? row : {};
  const name = String(r.name || '').trim();
  const tools = Array.isArray(r.tools) ? [...new Set(r.tools.map((t) => String(t || '').trim()).filter(Boolean))].sort() : [];
  return {
    name,
    label: cleanLabel(r.label, name),
    description: String(r.description || ''),
    enabled: r.enabled === true,
    configured: r.configured !== false,
    tools,
    plugin: isPlugin(name),
  };
}

export function normaliseToolsets(payload) {
  const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.toolsets) ? payload.toolsets : []);
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const row = normaliseToolset(raw);
    if (!row.name || seen.has(row.name)) continue;
    seen.add(row.name);
    out.push(row);
  }
  return out;
}

/** False when the description only repeats the tool names (Hermes describes some sets as "web_search, web_extract"). */
export function describesMoreThanTools(row) {
  const text = String(row?.description || '').trim();
  if (!text) return false;
  const tools = new Set((row?.tools || []).map((name) => String(name).toLowerCase()));
  const words = text.toLowerCase().split(/[\s,;/()]+/).filter(Boolean);
  return words.some((word) => !tools.has(word));
}

/** The rows the page shows (hidden names removed). */
export function visibleRows(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => row && !isHidden(row.name));
}

export function groupOf(name) {
  const key = String(name || '');
  const group = GROUPS.find((item) => item.names.includes(key));
  return group ? group.id : 'more';
}

/** A row is "ready" when it is on and set up; Desktop's "x of y on" counts exactly these (skills-tools §4.1). */
export function isReady(row) {
  return Boolean(row?.enabled && row?.configured);
}

/** 'ready' | 'needs-setup' (on but not set up) | 'off' | 'off-needs-setup'. */
export function rowState(row) {
  if (!row) return 'off';
  if (row.enabled) return row.configured ? 'ready' : 'needs-setup';
  return row.configured ? 'off' : 'off-needs-setup';
}

/** Counts over the visible rows: ready (enabled && configured), total, on (enabled), needsSetup (on, not set up). */
export function counts(rows) {
  const list = visibleRows(rows);
  return {
    ready: list.filter(isReady).length,
    total: list.length,
    on: list.filter((row) => row.enabled).length,
    off: list.filter((row) => !row.enabled).length,
    needsSetup: list.filter((row) => row.enabled && !row.configured).length,
    plugins: list.filter((row) => row.plugin).length,
    hidden: (Array.isArray(rows) ? rows : []).length - list.length,
  };
}

function terms(query) {
  return String(query || '').toLowerCase().split(/\s+/).map((term) => term.trim()).filter(Boolean);
}

/** Every term must appear in the label, key, description or one of the tool names. */
export function matchesSearch(row, query) {
  const list = terms(query);
  if (!list.length) return true;
  const hay = [row.label, row.name, row.name.replace(/_/g, ' '), row.description, ...(row.tools || [])].join(' ').toLowerCase();
  return list.every((term) => hay.includes(term));
}

export const DEFAULT_FILTERS = Object.freeze({ search: '', off: false, setup: false });

export function filtersActive(filters = {}) {
  return Boolean(String(filters.search || '').trim() || filters.off || filters.setup);
}

/** Search + boolean filters: `off` keeps turned-off rows, `setup` keeps rows that are not set up (either may combine). */
export function filterRows(rows, filters = {}) {
  return visibleRows(rows).filter((row) => {
    if (!matchesSearch(row, filters.search)) return false;
    if (filters.off && row.enabled) return false;
    if (filters.setup && row.configured) return false;
    return true;
  });
}

/**
 * Group rows for display: groups in GROUPS order, members in each group's listed order, then any others in the order
 * Hermes sent them (built-ins before plugins, as Hermes lists them). Empty groups are left out.
 */
export function groupRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const buckets = new Map(GROUPS.map((group) => [group.id, []]));
  for (const row of list) buckets.get(groupOf(row.name)).push(row);
  return GROUPS.map((group) => {
    const members = buckets.get(group.id);
    const order = (row) => {
      const index = group.names.indexOf(row.name);
      return index < 0 ? group.names.length + list.indexOf(row) : index;
    };
    return { id: group.id, rows: [...members].sort((a, b) => order(a) - order(b)) };
  }).filter((group) => group.rows.length);
}

// ---------------------------------------------------------------------------------------------------------------
// Provider config (GET /api/tools/toolsets/{name}/config; skills-tools §4.2)

export const PROVIDER_STATUSES = Object.freeze(['ready', 'needs_keys', 'needs_auth', 'needs_setup']);

function envRows(list) {
  return (Array.isArray(list) ? list : []).map((entry) => ({
    key: String(entry?.key || ''),
    prompt: String(entry?.prompt || entry?.key || ''),
    url: typeof entry?.url === 'string' ? entry.url : '',
    isSet: entry?.is_set === true,
  })).filter((entry) => entry.key);
}

export function normaliseProvider(row) {
  const r = row && typeof row === 'object' ? row : {};
  const status = PROVIDER_STATUSES.includes(r.status) ? r.status : 'ready';
  return {
    name: String(r.name || ''),
    badge: String(r.badge || ''),
    tag: String(r.tag || ''),
    status,
    active: r.is_active === true,
    env: envRows(r.env_vars),
    altEnv: envRows(r.alt_env_vars),
    postSetup: r.post_setup ? String(r.post_setup) : '',
    managed: Boolean(r.managed_nous_feature || r.requires_nous_auth),
    feature: r.managed_nous_feature ? String(r.managed_nous_feature) : '',
    authDetail: r.auth_detail === 'signed_out' || r.auth_detail === 'not_entitled' ? r.auth_detail : '',
    webBackend: r.web_backend ? String(r.web_backend) : '',
    capabilities: Array.isArray(r.capabilities) ? r.capabilities.map(String) : [],
  };
}

export function normaliseConfig(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const providers = (Array.isArray(p.providers) ? p.providers : []).map(normaliseProvider).filter((row) => row.name);
  const out = {
    name: String(p.name || ''),
    hasCategory: p.has_category === true && providers.length > 0,
    providers,
    active: typeof p.active_provider === 'string' && p.active_provider ? p.active_provider : (providers.find((row) => row.active)?.name || ''),
  };
  if ('active_search_backend' in p || 'active_extract_backend' in p) {
    out.web = {
      search: p.active_search_backend ? String(p.active_search_backend) : '',
      extract: p.active_extract_backend ? String(p.active_extract_backend) : '',
      searchViaNous: p.search_via_nous === true,
      extractViaNous: p.extract_via_nous === true,
    };
  }
  return out;
}

/** Every key the toolset's env route accepts: the union of its providers' `env_vars` (tools.py 652-661). */
export function allowedKeys(config) {
  const keys = new Set();
  for (const provider of config?.providers || []) for (const entry of provider.env) keys.add(entry.key);
  return keys;
}

/** The provider the inspector focuses first: the active one, else the first that is ready, else the first. */
export function focusProvider(config, wanted = '') {
  const list = config?.providers || [];
  return list.find((row) => row.name === wanted) || list.find((row) => row.active) || list.find((row) => row.status === 'ready') || list[0] || null;
}

/** The body of PUT …/env: only keys that were typed (trimmed, non-empty) and that the route accepts. */
export function envPayload(values, allowed) {
  const env = {};
  for (const [key, raw] of Object.entries(values || {})) {
    const value = String(raw ?? '').trim();
    if (!value) continue;
    if (allowed && !allowed.has(key)) continue;
    env[key] = value;
  }
  return env;
}

/** A provider's name for a web backend id (for "Search uses …"), or the id itself. */
export function backendLabel(config, backend) {
  const id = String(backend || '');
  if (!id) return '';
  const row = (config?.providers || []).find((provider) => provider.webBackend === id && !provider.managed)
    || (config?.providers || []).find((provider) => provider.webBackend === id);
  return row ? row.name : id;
}

// ---------------------------------------------------------------------------------------------------------------
// Models (GET /api/tools/toolsets/{name}/models; image_gen and video_gen only)

export function normaliseModels(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const models = (Array.isArray(p.models) ? p.models : []).map((model) => ({
    id: String(model?.id || ''),
    display: String(model?.display || model?.id || ''),
    speed: String(model?.speed || ''),
    strengths: String(model?.strengths || ''),
    price: String(model?.price || ''),
  })).filter((model) => model.id);
  return {
    has: p.has_models === true && models.length > 0,
    provider: p.provider ? String(p.provider) : '',
    models,
    current: p.current ? String(p.current) : '',
    fallback: p.default ? String(p.default) : '',
  };
}

/** The model shown as chosen: the stored one, else Hermes' default for the backend. */
export function chosenModel(models) {
  if (!models?.has) return '';
  const ids = models.models.map((model) => model.id);
  if (models.current && ids.includes(models.current)) return models.current;
  if (models.fallback && ids.includes(models.fallback)) return models.fallback;
  return '';
}

// ---------------------------------------------------------------------------------------------------------------
// Terminal backends (GET /api/tools/terminal/backends; skills-tools §5.1)

export const BACKEND_STATUSES = Object.freeze(['ready', 'needs_setup', 'unavailable']);

export function normaliseBackends(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const list = (Array.isArray(p.backends) ? p.backends : []).map((row) => ({
    name: String(row?.name || ''),
    label: String(row?.label || row?.name || ''),
    description: String(row?.description || ''),
    status: BACKEND_STATUSES.includes(row?.status) ? row.status : 'unavailable',
    detail: String(row?.detail || ''),
    active: row?.active === true,
  })).filter((row) => row.name);
  const active = typeof p.active === 'string' && p.active ? p.active : (list.find((row) => row.active)?.name || '');
  for (const row of list) row.active = row.name === active;
  return { active, list };
}

/** Picking a backend that is not ready asks first (DESIGN §6.4; Desktop asks too). */
export function backendNeedsConfirm(row) {
  return Boolean(row) && row.status !== 'ready';
}

// ---------------------------------------------------------------------------------------------------------------
// Computer Use (GET /api/tools/computer-use/status; HA/tools/computer_use/permissions.py 88-119)

/** 'unsupported' | 'missing' | 'error' | 'needs-grant' | 'ready' | 'unknown'. */
export function computerUseState(status) {
  if (!status || typeof status !== 'object') return 'unknown';
  if (status.platform_supported === false) return 'unsupported';
  if (!status.installed) return 'missing';
  if (status.error) return 'error';
  if (status.ready === true) return 'ready';
  return 'needs-grant';
}

export function computerUseChecks(status) {
  return (Array.isArray(status?.checks) ? status.checks : []).map((check) => ({
    label: String(check?.label || ''),
    status: String(check?.status || ''),
    message: String(check?.message || ''),
  })).filter((check) => check.label);
}

// ---------------------------------------------------------------------------------------------------------------
// Read-only test tiers (BUILD-PLAN §8.3)

const TIER_ORDER = { A: 1, B1: 2, B2: 3 };

/** May this read run? need: 'A' | 'B1' | 'B2' | 'write' | 'never'. Outside the read-only test everything runs. */
export function tierAllows(readOnly, tier, need) {
  if (!readOnly) return true;
  if (need === 'write' || need === 'never') return false;
  return (TIER_ORDER[tier] ?? 0) >= (TIER_ORDER[need] ?? 0);
}

/** `/config` is Tier A only for `file` (no provider category, never outbound); every other one may reach the portal. */
export function configNeed(name) {
  return String(name || '') === 'file' ? 'A' : 'B2';
}

export const CONFIG_HOST = 'portal.nousresearch.com';

/** The action-log line worth showing as a failure's detail: the last non-empty line. */
export function lastLine(lines) {
  const list = Array.isArray(lines) ? lines : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const text = String(list[i] ?? '').trim();
    if (text) return text.length > 300 ? `${text.slice(0, 297)}…` : text;
  }
  return '';
}

/** Only https links open in the browser ("Get a key"). */
export function isOpenableUrl(url) {
  return /^https:\/\/[^\s/]+\.[^\s/]+/i.test(String(url || ''));
}
