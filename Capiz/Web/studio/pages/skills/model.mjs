// Capiz › Skills: pure logic (no DOM, no network). Grouping, sorting and filters for the Installed tab, bulk
// switch plans and their sequential runner, SKILL.md frontmatter helpers, hub catalog helpers, read-only tier checks
// and the parsers for the Skills Hub action logs (install, uninstall, update). Node tests:
// tests/stage2/skills/tests/model.test.mjs. Shapes: analysis/stage2/skills-tools.md §2-3.

/** `hermes-agent` can never be turned off (HA/agent/skill_utils.py:238-240; a toggle-off is silently dropped). */
export const ESSENTIAL = Object.freeze(['hermes-agent']);
export const NOUS_REPO = 'NousResearch/hermes-agent';
export const PROVENANCES = Object.freeze(['bundled', 'hub', 'agent', 'external']);
export const SORTS = Object.freeze(['name', 'most-used', 'least-used']);
/** The sources one hub search fans out to (HA/hermes_cli/web_routers/skills.py:34-44). Brand names, not copy. */
export const SOURCE_LABELS = Object.freeze({
  official: 'Official',
  'hermes-index': 'Hermes index',
  'skills-sh': 'skills.sh',
  'well-known': 'Well-known',
  url: 'Web link',
  github: 'GitHub',
  clawhub: 'ClawHub',
  lobehub: 'LobeHub',
  'browse-sh': 'browse.sh',
});
export const SEARCH_SOURCES = Object.freeze(['skills-sh', 'github', 'clawhub', 'lobehub', 'browse-sh', 'well-known']);

export function isEssential(name) {
  return ESSENTIAL.includes(String(name || ''));
}

/** A category id ('' for skills without a category) → a sentence-case title; '' gives `general`. */
export function categoryTitle(category, general = 'General') {
  const text = String(category || '').replace(/[-_]+/g, ' ').trim();
  if (!text) return general;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function sourceLabel(id) {
  const key = String(id || '');
  return SOURCE_LABELS[key] || key || '';
}

/** Normalise one /api/skills row (defensive: Hermes sends exactly these keys, older builds may miss some). */
export function normaliseSkill(row) {
  const r = row && typeof row === 'object' ? row : {};
  const provenance = PROVENANCES.includes(r.provenance) ? r.provenance : 'agent';
  const usage = Number.isFinite(Number(r.usage)) ? Math.max(0, Math.trunc(Number(r.usage))) : 0;
  return {
    name: String(r.name || ''),
    description: String(r.description || ''),
    category: r.category ? String(r.category) : '',
    locked: r.locked === true,
    enabled: isEssential(r.name) ? true : r.enabled !== false,
    usage,
    provenance,
  };
}

export function normaliseSkills(payload) {
  const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.skills) ? payload.skills : []);
  return list.map(normaliseSkill).filter((row) => row.name);
}

export function skillCounts(rows) {
  const list = Array.isArray(rows) ? rows : [];
  return {
    total: list.length,
    on: list.filter((row) => row.enabled).length,
    off: list.filter((row) => !row.enabled).length,
    unused: list.filter((row) => row.enabled && !isEssential(row.name) && !row.usage).length,
    locked: list.filter((row) => row.locked).length,
    hub: list.filter((row) => row.provenance === 'hub').length,
  };
}

function terms(query) {
  return String(query || '').toLowerCase().split(/\s+/).map((term) => term.trim()).filter(Boolean);
}

/** Every search term must appear in the name, description or category (DESIGN §4.4: all terms). */
export function matchesSearch(row, query) {
  const list = terms(query);
  if (!list.length) return true;
  const hay = `${row.name} ${row.description} ${row.category || ''} ${(row.tags || []).join(' ')}`.toLowerCase();
  return list.every((term) => hay.includes(term));
}

export const DEFAULT_FILTERS = Object.freeze({ search: '', source: 'all', category: 'all', sort: 'name', off: false, unused: false, locked: false });

export function filtersActive(filters = {}) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  return Boolean(f.search.trim()) || f.source !== 'all' || f.category !== 'all' || f.off || f.unused || f.locked;
}

export function filterSkills(rows, filters = {}) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    if (f.source !== 'all' && row.provenance !== f.source) return false;
    if (f.category !== 'all' && (row.category || '') !== f.category) return false;
    if (f.off && row.enabled) return false;
    if (f.unused && row.usage > 0) return false;
    if (f.locked && !row.locked) return false;
    return matchesSearch(row, f.search);
  });
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator(undefined, { sensitivity: 'base', numeric: true }) : null;
const byName = (a, b) => (collator ? collator.compare(a.name, b.name) : a.name.localeCompare(b.name));

export function sortSkills(rows, sort = 'name') {
  const list = (Array.isArray(rows) ? rows : []).slice();
  if (sort === 'most-used') return list.sort((a, b) => (b.usage - a.usage) || byName(a, b));
  if (sort === 'least-used') return list.sort((a, b) => (a.usage - b.usage) || byName(a, b));
  return list.sort(byName);
}

/** Groups by category (no category → General, listed last), each group sorted. [{ id, title, rows }]. */
export function groupSkills(rows, { sort = 'name', general = 'General' } = {}) {
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = row.category || '';
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  const ids = [...groups.keys()].sort((a, b) => {
    if (!a) return 1;
    if (!b) return -1;
    return collator ? collator.compare(categoryTitle(a), categoryTitle(b)) : a.localeCompare(b);
  });
  return ids.map((id) => ({ id, title: categoryTitle(id, general), rows: sortSkills(groups.get(id), sort) }));
}

/** Category ids present in the rows ('' last), for the Category pop-up. */
export function skillCategories(rows) {
  return groupSkills(rows).map((group) => group.id);
}

// ---------------------------------------------------------------------------------------------------------------
// Bulk switches (DESIGN §6.3 overflow): sequential PUTs, stop at the first failure, one refetch afterwards.

/** The changes a bulk action makes. kind: 'all-on' | 'all-off' | 'unused-off'. `hermes-agent` is never turned off. */
export function bulkPlan(rows, kind) {
  const list = Array.isArray(rows) ? rows : [];
  if (kind === 'all-on') return list.filter((row) => !row.enabled).map((row) => ({ name: row.name, enabled: true }));
  if (kind === 'all-off') return list.filter((row) => row.enabled && !isEssential(row.name)).map((row) => ({ name: row.name, enabled: false }));
  if (kind === 'unused-off') return list.filter((row) => row.enabled && !isEssential(row.name) && !row.usage).map((row) => ({ name: row.name, enabled: false }));
  return [];
}

/**
 * Apply changes one after another with `apply(change)` (async). Stops at the first failure.
 * Resolves { done, total, failed: { change, error } | null, aborted }.
 */
export async function runSequential(changes, apply, { onProgress, signal } = {}) {
  const list = Array.isArray(changes) ? changes : [];
  let done = 0;
  for (const change of list) {
    if (signal?.aborted) return { done, total: list.length, failed: null, aborted: true };
    try { onProgress?.({ done, total: list.length, change }); } catch { /* a progress callback never stops the run */ }
    try {
      await apply(change);
    } catch (error) {
      if (error?.name === 'AbortError' || signal?.aborted) return { done, total: list.length, failed: null, aborted: true };
      return { done, total: list.length, failed: { change, error }, aborted: false };
    }
    done += 1;
  }
  try { onProgress?.({ done, total: list.length, change: null }); } catch { /* ignore */ }
  return { done, total: list.length, failed: null, aborted: false };
}

// ---------------------------------------------------------------------------------------------------------------
// SKILL.md

/** Text after the YAML frontmatter (a leading `---` block); the text itself when there is none or it is unclosed. */
export function stripFrontmatter(text) {
  const value = String(text ?? '').replace(/^\uFEFF/, '');
  if (!/^---[ \t]*\r?\n/.test(value)) return value;
  const match = /\r?\n---[ \t]*(\r?\n|$)/.exec(value.slice(3));
  if (!match) return value;
  return value.slice(3 + match.index + match[0].length).replace(/^\s*\r?\n/, '');
}

/** Top-level `key: value` pairs of the frontmatter, or null when there is none. */
export function readFrontmatter(text) {
  const value = String(text ?? '').replace(/^\uFEFF/, '');
  if (!/^---[ \t]*\r?\n/.test(value)) return null;
  const match = /\r?\n---[ \t]*(\r?\n|$)/.exec(value.slice(3));
  if (!match) return null;
  const block = value.slice(3, 3 + match.index);
  const out = {};
  for (const line of block.split(/\r?\n/)) {
    if (!line.trim() || /^[\s#]/.test(line) || !line.includes(':')) continue;
    const at = line.indexOf(':');
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return out;
}

/**
 * A light pre-check for the editor before it sends (Hermes has the final word): 'empty' | 'no_frontmatter' |
 * 'unclosed' | 'no_name' | 'no_description' | 'no_body' | null.
 */
export function checkSkillText(text) {
  const value = String(text ?? '').replace(/^\uFEFF/, '');
  if (!value.trim()) return 'empty';
  if (!value.startsWith('---')) return 'no_frontmatter';
  const fm = readFrontmatter(value);
  if (!fm) return 'unclosed';
  if (!fm.name) return 'no_name';
  if (!fm.description) return 'no_description';
  if (!stripFrontmatter(value).trim()) return 'no_body';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Skills Hub catalog

/** What a catalog entry is: official (vendored), third-party (an upstream stub fetched at install), trusted, community. */
export function trustInfo(entry) {
  const trust = String(entry?.trust_level || '');
  const repo = entry?.repo ? String(entry.repo) : '';
  if (entry?.source === 'official' && trust === 'builtin') return { kind: 'official', repo: '' };
  if (trust === 'trusted' && repo && repo !== NOUS_REPO) return { kind: 'third-party', repo };
  if (trust === 'trusted') return { kind: 'trusted', repo };
  if (trust === 'builtin') return { kind: 'official', repo: '' };
  return { kind: 'community', repo };
}

export function normaliseHubEntry(entry) {
  const e = entry && typeof entry === 'object' ? entry : {};
  return {
    name: String(e.name || ''),
    description: String(e.description || ''),
    source: String(e.source || ''),
    identifier: String(e.identifier || ''),
    trust_level: String(e.trust_level || 'community'),
    repo: e.repo ? String(e.repo) : '',
    tags: Array.isArray(e.tags) ? e.tags.map(String) : [],
    category: e.category ? String(e.category) : '',
    installed: e.installed === true,
  };
}

export function normaliseOfficial(payload) {
  const list = Array.isArray(payload?.skills) ? payload.skills : (Array.isArray(payload) ? payload : []);
  return list.map(normaliseHubEntry).filter((entry) => entry.identifier && entry.name);
}

/** Installed check for a search result against the `installed` map (identifier → …; ClawHub also as clawhub/<slug>). */
export function isInstalledEntry(entry, installedMap = {}) {
  if (entry?.installed === true) return true;
  const map = installedMap && typeof installedMap === 'object' ? installedMap : {};
  const id = String(entry?.identifier || '');
  if (!id) return false;
  if (map[id]) return true;
  if (entry?.source === 'clawhub') {
    if (map[`clawhub/${id}`]) return true;
    if (id.startsWith('clawhub/') && map[id.slice('clawhub/'.length)]) return true;
  }
  return false;
}

export function filterHub(entries, { search = '', category = 'all' } = {}) {
  return (Array.isArray(entries) ? entries : []).filter((entry) => {
    if (category !== 'all' && (entry.category || '') !== category) return false;
    return matchesSearch(entry, search);
  }).sort(byName);
}

export function hubCategories(entries) {
  const ids = [...new Set((Array.isArray(entries) ? entries : []).map((entry) => entry.category || ''))];
  return ids.sort((a, b) => {
    if (!a) return 1;
    if (!b) return -1;
    return collator ? collator.compare(categoryTitle(a), categoryTitle(b)) : a.localeCompare(b);
  });
}

/** Search answer → { results, counts: [{ id, label, count }], timedOut: [{ id, label }], installed }. */
export function normaliseSearch(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const results = (Array.isArray(p.results) ? p.results : []).map(normaliseHubEntry).filter((entry) => entry.identifier);
  const counts = Object.entries(p.source_counts && typeof p.source_counts === 'object' ? p.source_counts : {})
    .map(([id, count]) => ({ id, label: sourceLabel(id), count: Number(count) || 0 }))
    .filter((item) => item.count > 0)
    .sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label));
  const timedOut = (Array.isArray(p.timed_out) ? p.timed_out : []).map((id) => ({ id: String(id), label: sourceLabel(id) }));
  const installed = p.installed && typeof p.installed === 'object' ? p.installed : {};
  return { results, counts, timedOut, installed };
}

// ---------------------------------------------------------------------------------------------------------------
// Read-only test tiers (BUILD-PLAN §8.3)

const TIER_ORDER = { A: 0, B1: 1, B2: 2 };

/** May this call be made? need: 'A' | 'B1' | 'B2' | 'write' | 'never'. Outside the read-only test everything may. */
export function tierAllows(readOnly, tier, need) {
  if (!readOnly) return true;
  if (need === 'write' || need === 'never') return false;
  const have = TIER_ORDER[tier] ?? 0;
  return have >= (TIER_ORDER[need] ?? 0);
}

/** The tier a hub preview needs: B1 for an official/… identifier (local or github.com), never otherwise. */
export function previewNeed(identifier) {
  return String(identifier || '').startsWith('official/') ? 'B1' : 'never';
}

// ---------------------------------------------------------------------------------------------------------------
// Skills Hub action logs (hermes -p <agent> skills install|uninstall|update …; HA/hermes_cli/skills_hub.py 839-1177)

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];

function cleanLines(input) {
  const list = Array.isArray(input) ? input : String(input ?? '').split('\n');
  return list.map((line) => String(line ?? '').replace(ANSI, '').replace(/\r$/, ''));
}

/** "Blocked (community source + dangerous verdict, 3 findings)" → { trust, verdict, count } (or null). */
export function parsePolicyReason(text) {
  const m = /\((\w[\w-]*) source \+ (\w+) verdict, (\d+) findings?\)/i.exec(String(text || ''));
  return m ? { trust: m[1].toLowerCase(), verdict: m[2].toLowerCase(), count: Number(m[3]) } : null;
}

/**
 * Parse a scan report block printed by the install child ("Scan: name (source/trust)  Verdict: X", findings lines,
 * "Decision: … — reason"). Returns null when the log has none.
 */
export function parseScanBlock(input) {
  let scan = null;
  for (const line of cleanLines(input)) {
    const trimmed = line.trim();
    let m = /^Scan:\s+(.+?)\s+\(([^()/]+)\/([^()]+)\)\s+Verdict:\s+([A-Za-z]+)/.exec(trimmed);
    if (m) {
      scan = { name: m[1], source: m[2], trust: m[3].toLowerCase(), verdict: m[4].toLowerCase(), findings: [], decision: '', reason: '' };
      continue;
    }
    if (!scan) continue;
    m = /^(CRITICAL|HIGH|MEDIUM|LOW|INFO)\s+(\S+)\s+(.+?):(\d+)\s+"(.*)"$/.exec(trimmed);
    if (m) {
      scan.findings.push({ severity: m[1].toLowerCase(), category: m[2], file: m[3].trim(), line: Number(m[4]), description: m[5] });
      continue;
    }
    m = /^Decision:\s+(ALLOWED|BLOCKED|NEEDS CONFIRMATION)\s*[—–-]+\s*(.*)$/.exec(trimmed);
    if (m) {
      scan.decision = m[1] === 'ALLOWED' ? 'allow' : m[1] === 'BLOCKED' ? 'block' : 'ask';
      scan.reason = m[2].trim();
    }
  }
  if (scan) scan.findings.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  return scan;
}

/**
 * The outcome of an install log. outcome: 'installed' | 'exists' | 'scan-blocked' | 'policy-blocked' | 'fetch-failed'
 * | 'unknown'. Also: path, files, thirdParty, message (the block or error sentence), hard (Hermes never installs it,
 * even with --force), policy ({ trust, verdict, count } from the old-style line), scan (parseScanBlock).
 */
export function parseInstallLog(input) {
  const lines = cleanLines(input);
  const out = { outcome: 'unknown', path: '', files: [], thirdParty: '', message: '', hard: false, policy: null, scan: parseScanBlock(lines) };
  for (const line of lines) {
    const t = line.trim();
    let m;
    if ((m = /^Not installed:\s*(.*)$/.exec(t))) {
      out.outcome = 'scan-blocked';
      out.message = m[1];
      out.hard = /never installs/i.test(m[1]);
    } else if ((m = /^Installation blocked:\s*(.*)$/.exec(t))) {
      out.outcome = 'policy-blocked';
      out.message = m[1];
      out.policy = parsePolicyReason(m[1]);
      out.hard = /does not override/i.test(m[1]) || (out.policy?.verdict === 'dangerous' && out.policy?.trust !== 'builtin');
    } else if ((m = /^Warning:\s*'([^']+)' is already installed/.exec(t))) {
      if (out.outcome === 'unknown') { out.outcome = 'exists'; out.message = t.replace(/^Warning:\s*/, ''); }
    } else if ((m = /^Error:\s*(.*)$/.exec(t))) {
      if (out.outcome === 'unknown') { out.outcome = 'fetch-failed'; out.message = m[1]; }
    } else if ((m = /^Installed:\s*(.+)$/.exec(t))) {
      out.path = m[1].trim();
      if (out.outcome === 'unknown') out.outcome = 'installed';
    } else if ((m = /^Files:\s*(.+)$/.exec(t))) {
      out.files = m[1].split(',').map((name) => name.trim()).filter(Boolean);
    } else if ((m = /^Third-party content:\s*(.+)$/.exec(t))) {
      out.thirdParty = m[1].trim();
    }
  }
  return out;
}

/** The update log (one shared `skills-update` action): { updated, skipped, failed, none }. */
export function parseUpdateLog(input) {
  const out = { updated: [], skipped: [], failed: [], none: false };
  let current = '';
  for (const line of cleanLines(input)) {
    const t = line.trim();
    let m;
    if (/^No updates available\.?$/i.test(t)) out.none = true;
    else if ((m = /^Updating:\s*(\S+)/.exec(t))) current = m[1];
    else if ((m = /^Skipping:\s*(\S+)/.exec(t))) { if (!out.skipped.includes(m[1])) out.skipped.push(m[1]); }
    else if (/^Installed:/.test(t) && current) { if (!out.updated.includes(current)) out.updated.push(current); current = ''; }
    else if (/^Not installed:/.test(t) && current) { if (!out.failed.includes(current)) out.failed.push(current); current = ''; }
  }
  return out;
}

/** The uninstall log: { ok, message }. */
export function parseUninstallLog(input) {
  for (const line of cleanLines(input)) {
    const t = line.trim();
    if (/^Uninstalled\b/.test(t)) return { ok: true, message: t };
    const m = /^Error:\s*(.*)$/.exec(t);
    if (m) return { ok: false, message: m[1] };
  }
  return { ok: false, message: '' };
}

/** A path for display: the home folder as ~, and only the last segments when it is long (the full path is a tooltip). */
export function shortPath(path, { max = 44, keep = 3 } = {}) {
  const value = String(path || '').replace(/^\/Users\/[^/]+(?=\/|$)/, '~');
  if (value.length <= max) return value;
  const parts = value.split('/').filter(Boolean);
  if (parts.length <= keep) return value;
  return `…/${parts.slice(-keep).join('/')}`;
}

/** The last non-empty log line (for a one-line failure detail). */
export function lastLine(input) {
  const lines = cleanLines(input).map((line) => line.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : '';
}

/**
 * What the page says when an install action ends. poll: { status: 'ok'|'failed'|'unknown'|'timeout'|'gone', lines }.
 * Returns { key, ok, parsed } with key ∈ installed | exists | blocked | fetch | failed | gone | timeout.
 */
export function installResult(poll) {
  const parsed = parseInstallLog(poll?.lines || []);
  const status = poll?.status;
  if (status === 'gone' || status === 'unknown') return { key: 'gone', ok: false, parsed };
  if (status === 'timeout') return { key: 'timeout', ok: false, parsed };
  if (status === 'ok') return { key: parsed.outcome === 'exists' ? 'exists' : 'installed', ok: true, parsed };
  if (parsed.outcome === 'scan-blocked' || parsed.outcome === 'policy-blocked') return { key: 'blocked', ok: false, parsed };
  if (parsed.outcome === 'fetch-failed') return { key: 'fetch', ok: false, parsed };
  return { key: 'failed', ok: false, parsed };
}

/** A scan report shape for kit.scanReport from a parsed log block (findings carry the matched text). */
export function scanFromLog(parsed) {
  const scan = parsed?.scan;
  if (!scan && !parsed?.policy) return null;
  const verdict = scan?.verdict || parsed?.policy?.verdict || '';
  return {
    verdict,
    policy: scan?.decision || 'block',
    policyReason: scan?.reason || parsed?.message || '',
    findings: scan?.findings || [],
  };
}
