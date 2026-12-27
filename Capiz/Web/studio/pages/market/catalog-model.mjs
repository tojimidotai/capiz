// Capiz › Hermes Market: the catalog model (pure; no DOM, no network). Facets, search, sort and the
// "Works on this Mac" verdict for the curated plugin catalog that GET /api/dashboard/plugins/catalog returns
// (analysis/stage2/market-plugins-kanban.md §2.2-2.3, DESIGN §6.1). Node tests: tests/stage2/market/tests/.

export const HERMES_VERSION = '1.0.7';
export const HOST_PLATFORM = 'darwin';

/** Hermes' catalog categories (HA/hermes_cli/plugin_catalog.py:45) in Capiz's menu order (Desktop last: most of those
 *  plugins only add to Hermes Desktop's window), plus Capiz's bucket for anything else. */
export const CATEGORIES = Object.freeze(['tools', 'automation', 'memory', 'models', 'voice', 'web', 'platform', 'general', 'desktop']);
export const UNCATEGORIZED = 'uncategorized';
export const TIERS = Object.freeze(['official', 'verified', 'community']);
const TIER_RANK = Object.freeze({ official: 0, verified: 1, community: 2 });
export const SORTS = Object.freeze(['recommended', 'name', 'category']);

const PLATFORM_ALIASES = Object.freeze({ macos: 'darwin', mac: 'darwin', osx: 'darwin', 'mac os': 'darwin', windows: 'win32', win: 'win32' });

// ---------------------------------------------------------------------------------------------------------------
// Versions and platforms

/** [major, minor, patch] from "1.0.7", "v1.1", ">=9.0" (non-numeric parts ignored). */
export function parseVersion(text) {
  const parts = String(text ?? '').match(/\d+/g) || [];
  const nums = parts.slice(0, 3).map((part) => Number(part));
  while (nums.length < 3) nums.push(0);
  return nums;
}

/** -1, 0 or 1. */
export function compareVersions(a, b) {
  const x = Array.isArray(a) ? a : parseVersion(a);
  const y = Array.isArray(b) ? b : parseVersion(b);
  for (let i = 0; i < 3; i += 1) {
    if ((x[i] || 0) < (y[i] || 0)) return -1;
    if ((x[i] || 0) > (y[i] || 0)) return 1;
  }
  return 0;
}

const OPS = {
  '>=': (c) => c >= 0, '<=': (c) => c <= 0, '==': (c) => c === 0, '=': (c) => c === 0, '!=': (c) => c !== 0, '>': (c) => c > 0, '<': (c) => c < 0,
};

/**
 * Judge a `requires_hermes` spec against this Hermes (1.0.7), like the server's gate (plugins_cmd_catalog.py:334-354):
 * comma-separated clauses `<op><version>`; `~=X.Y` means ≥ X.Y within X; a bare version means "this or newer".
 * An unreadable spec is not held against the plugin (Hermes decides at install time).
 * Returns { ok, minimum } where `minimum` is the lowest version named by a ≥/>/~= clause ('' when none).
 */
export function requiresHermes(spec, version = HERMES_VERSION) {
  const text = String(spec ?? '').trim();
  if (!text) return { ok: true, minimum: '' };
  const current = parseVersion(version);
  let ok = true;
  let minimum = '';
  for (const raw of text.split(',')) {
    const clause = raw.trim();
    if (!clause) continue;
    const match = /^(>=|<=|==|!=|~=|=|>|<)?\s*v?(\d+(?:\.\d+){0,2})(?:\.\*)?$/.exec(clause);
    if (!match) continue;
    const op = match[1] || '>=';
    const wanted = match[2];
    if (op === '~=') {
      const parts = parseVersion(wanted);
      const depth = wanted.split('.').length;
      const upper = depth >= 3 ? [parts[0], parts[1] + 1, 0] : [parts[0] + 1, 0, 0];
      if (compareVersions(current, parts) < 0 || compareVersions(current, upper) >= 0) ok = false;
      if (!minimum || compareVersions(wanted, minimum) > 0) minimum = wanted;
      continue;
    }
    if (!OPS[op](compareVersions(current, wanted))) ok = false;
    if ((op === '>=' || op === '>') && (!minimum || compareVersions(wanted, minimum) > 0)) minimum = wanted;
  }
  return { ok, minimum };
}

/** Normalised platform ids ("macos" → "darwin", "windows" → "win32"). */
export function normalizePlatform(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return PLATFORM_ALIASES[key] || key;
}

/** True when the entry lists no platforms or lists this Mac's (plugins_cmd_catalog.py:320-331). */
export function platformOk(platforms, host = HOST_PLATFORM) {
  const list = (Array.isArray(platforms) ? platforms : []).map(normalizePlatform).filter(Boolean);
  return !list.length || list.includes(host);
}

/** { ok, reason: null | 'platform' | 'hermes', minimum } for "Works on this Mac". */
export function worksHere(entry, { host = HOST_PLATFORM, version = HERMES_VERSION } = {}) {
  if (!platformOk(entry?.platforms, host)) return { ok: false, reason: 'platform', minimum: '' };
  const needs = requiresHermes(entry?.requires_hermes ?? entry?.requires, version);
  if (!needs.ok) return { ok: false, reason: 'hermes', minimum: needs.minimum };
  return { ok: true, reason: null, minimum: needs.minimum };
}

/** A friendly platform name for the detail view. */
export function platformLabel(value) {
  const id = normalizePlatform(value);
  return { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }[id] || String(value ?? '');
}

// ---------------------------------------------------------------------------------------------------------------
// Entries

export function tierKey(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return TIERS.includes(key) ? key : 'community';
}

export function categoryKey(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return CATEGORIES.includes(key) ? key : UNCATEGORIZED;
}

/** True for an https URL (Hermes' is_https_url, plugin_catalog.py:85-92). */
export function isHttpsUrl(value) {
  try { return new URL(String(value)).protocol === 'https:'; } catch { return false; }
}

/** "github.com/owner/repo" for a repo URL (scheme and .git dropped), or the input. */
export function repoLabel(repo) {
  const text = String(repo ?? '').trim();
  if (!text) return '';
  try {
    const url = new URL(text);
    return `${url.host}${url.pathname.replace(/\.git$/, '').replace(/\/+$/, '')}`;
  } catch {
    return text.replace(/^git@([^:]+):/, '$1/').replace(/\.git$/, '');
  }
}

function strings(list) {
  return (Array.isArray(list) ? list : []).map((item) => String(item ?? '').trim()).filter(Boolean);
}

/** The lowercase search haystack: name, title, description, maintainer, category, tier and capability names. */
export function haystackOf(entry) {
  const caps = entry.capabilities || {};
  return [entry.name, entry.title, entry.description, entry.maintainer, entry.category, entry.tier,
    ...strings(caps.tools), ...strings(caps.hooks), ...strings(caps.middleware), ...strings(caps.env)]
    .filter(Boolean).join('\n').toLowerCase();
}

/** One catalog entry (PluginCatalogEntry.to_dict + the merge fields) in the page's shape. */
export function normalizeEntry(raw = {}) {
  const capabilities = raw.capabilities && typeof raw.capabilities === 'object' ? raw.capabilities : {};
  const sha = String(raw.sha ?? '');
  const entry = {
    name: String(raw.name ?? ''),
    title: String(raw.title || raw.name || ''),
    description: String(raw.description ?? ''),
    maintainer: String(raw.maintainer ?? ''),
    tier: tierKey(raw.tier),
    rawTier: String(raw.tier ?? ''),
    category: categoryKey(raw.category),
    rawCategory: String(raw.category ?? ''),
    version: String(raw.version ?? ''),
    requires: String(raw.requires_hermes ?? ''),
    platforms: strings(raw.platforms),
    image: isHttpsUrl(raw.image) ? String(raw.image) : '',
    screenshots: strings(raw.screenshots).filter(isHttpsUrl),
    readme: Boolean(raw.readme),
    docsUrl: isHttpsUrl(raw.docs_url) ? String(raw.docs_url) : '',
    repo: String(raw.repo ?? ''),
    repoLabel: repoLabel(raw.repo),
    subdir: String(raw.subdir ?? ''),
    sha,
    shaShort: String(raw.sha_short || sha.slice(0, 7)),
    capabilities: {
      tools: strings(capabilities.provides_tools),
      hooks: strings(capabilities.provides_hooks),
      middleware: strings(capabilities.provides_middleware),
      env: strings(capabilities.requires_env),
    },
    knownIssues: strings(raw.known_issues),
    installed: Boolean(raw.installed),
    installedSha: raw.installed_sha ? String(raw.installed_sha) : null,
    updateAvailable: Boolean(raw.update_available),
    runtimeStatus: raw.runtime_status ?? null,
    removed: false,
  };
  entry.works = worksHere({ platforms: entry.platforms, requires_hermes: entry.requires });
  entry.haystack = haystackOf(entry);
  return entry;
}

/** A `removed[]` item as a card the page can show (never installable). */
export function normalizeRemoved(raw = {}) {
  const entry = {
    name: String(raw.name ?? ''),
    title: String(raw.name ?? ''),
    description: String(raw.reason ?? ''),
    maintainer: '',
    tier: '',
    rawTier: '',
    category: '',
    rawCategory: '',
    version: '',
    requires: '',
    platforms: [],
    image: '',
    screenshots: [],
    readme: false,
    docsUrl: '',
    repo: String(raw.repo ?? ''),
    repoLabel: repoLabel(raw.repo),
    subdir: '',
    sha: '',
    shaShort: '',
    capabilities: { tools: [], hooks: [], middleware: [], env: [] },
    knownIssues: [],
    installed: false,
    installedSha: null,
    updateAvailable: false,
    runtimeStatus: null,
    removed: true,
    removedReason: String(raw.reason ?? ''),
    removedDate: String(raw.date ?? ''),
    works: { ok: true, reason: null, minimum: '' },
  };
  entry.haystack = [entry.name, entry.description, entry.repoLabel].join('\n').toLowerCase();
  return entry;
}

/** The whole catalog payload → { entries, removed, generatedAt, total }. Entries without a name are dropped. */
export function normalizeCatalog(payload = {}) {
  const entries = (Array.isArray(payload?.entries) ? payload.entries : []).map(normalizeEntry).filter((e) => e.name);
  const seen = new Set(entries.map((e) => e.name));
  const removed = (Array.isArray(payload?.removed) ? payload.removed : []).map(normalizeRemoved).filter((e) => e.name && !seen.has(e.name));
  return { entries, removed, generatedAt: payload?.generated_at ? String(payload.generated_at) : '', total: entries.length };
}

/** 'removed' | 'update' | 'installed' | null: the card's footer state. */
export function cardStatus(entry) {
  if (entry?.removed) return 'removed';
  if (entry?.installed && entry?.updateAvailable) return 'update';
  if (entry?.installed) return 'installed';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Search, facets, sort

/** Lowercase search terms (all must match). Quotes are ignored. */
export function searchTerms(query) {
  return String(query ?? '').toLowerCase().replace(/["“”]/g, ' ').split(/\s+/).map((term) => term.trim()).filter(Boolean);
}

export function matchesTerms(entry, terms) {
  if (!terms.length) return true;
  const hay = entry.haystack ?? haystackOf(entry);
  return terms.every((term) => hay.includes(term));
}

export const DEFAULT_FILTERS = Object.freeze({ query: '', tier: 'all', category: 'all', installedOnly: false, updatesOnly: false, worksHere: true, sort: 'recommended' });

/** Facet state from stored JSON (unknown values reset to defaults). */
export function normalizeFilters(raw = {}) {
  const value = raw && typeof raw === 'object' ? raw : {};
  return {
    query: typeof value.query === 'string' ? value.query.slice(0, 200) : '',
    tier: value.tier === 'all' || TIERS.includes(value.tier) ? value.tier : 'all',
    category: value.category === 'all' || value.category === UNCATEGORIZED || CATEGORIES.includes(value.category) ? value.category : 'all',
    installedOnly: value.installedOnly === true,
    updatesOnly: value.updatesOnly === true,
    worksHere: value.worksHere !== false,
    sort: SORTS.includes(value.sort) ? value.sort : 'recommended',
  };
}

/** True when any facet or query differs from the defaults (shows "Clear filters"). */
export function filtersActive(filters) {
  const f = normalizeFilters(filters);
  return Boolean(f.query.trim()) || f.tier !== 'all' || f.category !== 'all' || f.installedOnly || f.updatesOnly || !f.worksHere;
}

/**
 * Apply facets and search. Removed entries show only with no tier/category/installed/update facet (they have
 * none of those) and are never hidden by "Works on this Mac".
 */
export function filterEntries(entries, filters = {}) {
  const f = normalizeFilters(filters);
  const terms = searchTerms(f.query);
  return (Array.isArray(entries) ? entries : []).filter((entry) => {
    if (entry.removed) {
      if (f.tier !== 'all' || f.category !== 'all' || f.installedOnly || f.updatesOnly) return false;
      return matchesTerms(entry, terms);
    }
    if (f.tier !== 'all' && entry.tier !== f.tier) return false;
    if (f.category !== 'all' && entry.category !== f.category) return false;
    if (f.installedOnly && !entry.installed) return false;
    if (f.updatesOnly && !(entry.installed && entry.updateAvailable)) return false;
    if (f.worksHere && !entry.works?.ok) return false;
    return matchesTerms(entry, terms);
  });
}

function titleCompare(collator) {
  return (a, b) => collator.compare(a.title || a.name, b.title || b.name) || collator.compare(a.name, b.name);
}

/**
 * Sort a copy. recommended: tier (official, verified, community) then title; name: title A–Z; category: category
 * (in CATEGORIES order, uncategorized last) then title. Removed entries always go last.
 */
export function sortEntries(entries, sort = 'recommended', locale = 'en') {
  let collator;
  try { collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true }); } catch { collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true }); }
  const byTitle = titleCompare(collator);
  const catRank = (entry) => {
    const index = CATEGORIES.indexOf(entry.category);
    return index < 0 ? CATEGORIES.length : index;
  };
  const list = [...(Array.isArray(entries) ? entries : [])];
  list.sort((a, b) => {
    if (a.removed !== b.removed) return a.removed ? 1 : -1;
    if (sort === 'name') return byTitle(a, b);
    if (sort === 'category') return (catRank(a) - catRank(b)) || byTitle(a, b);
    return ((TIER_RANK[a.tier] ?? 3) - (TIER_RANK[b.tier] ?? 3)) || byTitle(a, b);
  });
  return list;
}

/** Counts for the facet menus over entries that pass every other facet (so the numbers say what a pick shows). */
export function facetCounts(entries, filters = {}) {
  const f = normalizeFilters(filters);
  const tiers = { all: 0, official: 0, verified: 0, community: 0 };
  const categories = { all: 0, [UNCATEGORIZED]: 0 };
  for (const key of CATEGORIES) categories[key] = 0;
  const tierBase = filterEntries(entries, { ...f, tier: 'all' }).filter((e) => !e.removed);
  for (const entry of tierBase) { tiers.all += 1; tiers[entry.tier] = (tiers[entry.tier] || 0) + 1; }
  const catBase = filterEntries(entries, { ...f, category: 'all' }).filter((e) => !e.removed);
  for (const entry of catBase) { categories.all += 1; categories[entry.category] = (categories[entry.category] || 0) + 1; }
  return { tiers, categories };
}

/** Filter + sort in one step. */
export function viewOf(catalog, filters = {}, locale = 'en') {
  const f = normalizeFilters(filters);
  const all = [...(catalog?.entries || []), ...(catalog?.removed || [])];
  return sortEntries(filterEntries(all, f), f.sort, locale);
}

/** Header numbers: total entries, installed and updates (for the scoped agent). */
export function summarize(catalog) {
  const entries = catalog?.entries || [];
  return {
    total: entries.length,
    installed: entries.filter((e) => e.installed).length,
    updates: entries.filter((e) => e.installed && e.updateAvailable).length,
    removed: (catalog?.removed || []).length,
  };
}
