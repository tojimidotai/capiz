// Capiz › Hermes Market: install / update outcome models (pure; no DOM, no network). They turn the
// plugins.manage answers (analysis/stage2/market-plugins-kanban.md §3-4) into what the sheets show, so the mapping
// is tested in node (tests/stage2/market/tests/) and the views only draw.

// ---------------------------------------------------------------------------------------------------------------
// Inspect (step 1)

/**
 * The inspect verdict: kind 'agent' | 'agent+desktop' | 'desktop-only' | 'failed', the declared host capabilities
 * with their server-written descriptions, the consent hash, the inspected commit, warnings (verbatim) and insecure.
 */
export function classifyInspect(result = {}) {
  const r = result && typeof result === 'object' ? result : {};
  const warnings = (Array.isArray(r.warnings) ? r.warnings : []).map(String).filter(Boolean);
  const insecure = r.insecure === true;
  if (r.ok !== true) {
    return { kind: 'failed', error: String(r.error || ''), warnings, insecure, capabilities: [], hash: '', sha: String(r.sha || '') };
  }
  const agent = r.agent === true;
  const desktop = r.desktop === true;
  const kind = agent && desktop ? 'agent+desktop' : agent ? 'agent' : desktop ? 'desktop-only' : 'failed';
  const caps = r.capabilities && typeof r.capabilities === 'object' ? r.capabilities : null;
  const declared = Array.isArray(caps?.declared) ? caps.declared.map(String).filter(Boolean) : [];
  const descriptions = caps?.descriptions && typeof caps.descriptions === 'object' ? caps.descriptions : {};
  return {
    kind,
    error: kind === 'failed' ? String(r.error || '') : '',
    agentName: r.agent_name ? String(r.agent_name) : '',
    sha: String(r.sha || ''),
    warnings,
    insecure,
    capabilities: agent ? declared.map((id) => ({ id, description: String(descriptions[id] || '') })) : [],
    hash: agent && declared.length ? String(caps?.hash || '') : '',
  };
}

/** The install request for a reviewed inspect: {action, catalog_name, inspected_sha, enable, capability_consent?, force?}. */
export function installParams({ catalogName, inspect, consent = 'none', force = false } = {}) {
  const params = { action: 'install', catalog_name: String(catalogName || ''), enable: true };
  if (inspect?.sha) params.inspected_sha = inspect.sha;
  // Exactly {sha, hash}: any other key is refused (4000) by the contract (tools_mcp_plugins.py:657-659).
  if (consent === 'allow' && inspect?.capabilities?.length && inspect.hash && inspect.sha) {
    params.capability_consent = { sha: inspect.sha, hash: inspect.hash };
  }
  if (force) params.force = true;
  return params;
}

// ---------------------------------------------------------------------------------------------------------------
// Scan reports (embedded in a refusal message)

const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];

/**
 * Read a scan report out of a refusal message. Hermes' own layout (format_scan_report, tools/skills_guard.py:1165):
 * `  CRITICAL execution      setup_hook.py:7          "match"`; the mock's: `  [critical] remote_exec  file.py:7  text`.
 * Returns { verdict: 'dangerous' | 'caution' | '', summary (first line), findings: [{severity, category, file, line, description}] }.
 */
export function parseScanReport(text) {
  const message = String(text ?? '');
  const lines = message.split(/\r?\n/);
  const summary = (lines.find((line) => line.trim()) || '').trim();
  let verdict = '';
  if (/\bdangerous\b/i.test(message)) verdict = 'dangerous';
  else if (/\bcaution\b/i.test(message)) verdict = 'caution';
  const findings = [];
  for (const line of lines) {
    let match = /^\s+\[(critical|high|medium|low|info)\]\s+(\S+)\s+(\S+?):(\d+)\s+(.*)$/i.exec(line);
    if (match) {
      findings.push({ severity: match[1].toLowerCase(), category: match[2], file: match[3], line: Number(match[4]), description: match[5].trim() });
      continue;
    }
    match = /^\s+(CRITICAL|HIGH|MEDIUM|LOW|INFO)\s+(\S+)\s+(\S+?)(?::(\d+))?\s+"(.*)"\s*$/.exec(line);
    if (match) {
      findings.push({ severity: match[1].toLowerCase(), category: match[2], file: match[3], line: match[4] ? Number(match[4]) : null, description: match[5] });
    }
  }
  findings.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  return { verdict, summary, findings };
}

// ---------------------------------------------------------------------------------------------------------------
// Install outcomes (step 3)

/** The uncut server message: api.mjs keeps only its first paragraph in `message` (see NOTES "Hooks needed"). */
export function fullMessage(error) {
  return String(error?.fullMessage ?? error?.rawMessage ?? error?.message ?? '');
}

/**
 * What an install failure means for the sheet:
 *  'exists'       5026 "already exists" (1.0.7 sends no data for it; data.reason 'exists' accepted too) → Replace
 *  'source_moved' 5026 data.reason 'source_moved' → Check again (re-inspect)
 *  'scan_blocked' 5026 whose message carries a scan report → the report; retry only for a caution verdict
 *  'timeout'      the client stopped waiting (the install may finish in Hermes) → re-list
 *  'readonly' | 'offline' | 'unavailable' | 'scope' | 'refused' (any other refusal, message shown)
 */
export function classifyInstallError(error) {
  const kind = String(error?.kind || '');
  const code = Number(error?.code);
  const reason = String(error?.reason || error?.detail?.reason || '');
  const message = fullMessage(error);
  const first = String(error?.message || message).trim();
  if (kind === 'timeout') return { kind: 'timeout', message: first };
  if (kind === 'readonly') return { kind: 'readonly', message: first };
  if (kind === 'offline' || kind === 'unauthorized') return { kind: 'offline', message: first };
  if (kind === 'unavailable') return { kind: 'unavailable', message: first };
  if (kind === 'scope') return { kind: 'scope', message: first };
  if (reason === 'exists' || (code === 5026 && /already exists/i.test(message))) return { kind: 'exists', message: first };
  if (reason === 'source_moved') return { kind: 'source_moved', message: first };
  if (/security scan blocked/i.test(message)) {
    const report = parseScanReport(message);
    return { kind: 'scan_blocked', message: first, verdict: report.verdict || 'dangerous', summary: report.summary, findings: report.findings, report: message, retry: report.verdict === 'caution' };
  }
  return { kind: 'refused', message: first };
}

function list(value) {
  return (Array.isArray(value) ? value : []).map((item) => (item === null || item === undefined ? '' : item)).filter((item) => item !== '');
}

/**
 * The activation report (what works now, with the next chat, what needs settings or a restart) from an install,
 * toggle or update result (PluginActivation, tools_mcp_plugins.py:800-823).
 */
export function activationModel(result = {}) {
  const r = result && typeof result === 'object' ? result : {};
  const act = r.activation && typeof r.activation === 'object' ? r.activation : {};
  const live = act.live_now && typeof act.live_now === 'object' ? act.live_now : {};
  const now = act.activated_now && typeof act.activated_now === 'object' ? act.activated_now : {};
  const deferred = act.deferred && typeof act.deferred === 'object' ? act.deferred : {};
  const servers = list(live.mcp_servers).filter((s) => s && typeof s === 'object').map((s) => ({
    name: String(s.name || ''),
    connected: s.connected === true,
    tools: list(s.tools).map(String),
    error: s.connected === true ? '' : String(s.error || ''),
  }));
  const skills = list(live.skills).filter((s) => s && typeof s === 'object').map((s) => ({ name: String(s.name || ''), description: String(s.description || '') }));
  const missingDependencies = list(act.missing_dependencies).map(String);
  const missingIn = list(act.missing_in).map(String);
  const model = {
    name: String(r.plugin_name || r.name || act.name || ''),
    enabled: r.enabled !== false && r.kept_disabled !== true,
    keptDisabled: r.kept_disabled === true,
    gatewayReloaded: r.gateway_reloaded === true,
    servers,
    skills,
    commands: list(now.gateway_commands).map(String),
    hooks: list(now.hooks).map(String),
    callbacks: list(now.callbacks).map(String),
    dashboardApis: list(live.dashboard_apis).map(String),
    nextChat: { tools: list(deferred.tools).map(String), prompt: list(deferred.prompt).map(String) },
    missingEnv: list(r.missing_env).map(String),
    missingDependencies,
    missingIn,
    needsRestart: r.restart_required === true || missingDependencies.length > 0,
    loadError: act.load_error ? String(act.load_error) : '',
    dashboardFailed: list(act.dashboard_api_failed).map(String),
    pythonDependencies: list(r.python_dependencies).map(String),
    knownIssues: list(r.known_issues).map(String),
    // Hermes repeats each known issue as a "Known issue: …" warning; the report lists it once, under Known issues.
    warnings: list(r.warnings).map(String).filter((text) => !list(r.known_issues).some((issue) => text === `Known issue: ${issue}`)),
    platformsRestarted: list(r.platforms_restarted).map(String),
    hasAfterInstall: Boolean(r.after_install_path),
  };
  model.readyNowCount = servers.filter((s) => s.connected).length + skills.length + model.commands.length;
  model.empty = !servers.length && !skills.length && !model.commands.length && !model.hooks.length && !model.nextChat.tools.length
    && !model.nextChat.prompt.length && !model.missingEnv.length && !model.needsRestart && !model.knownIssues.length && !model.warnings.length;
  return model;
}

// ---------------------------------------------------------------------------------------------------------------
// Updates

/**
 * An update answer (plugins_cmd_update.py:347-401 as _plugins_update shapes it):
 *  'unchanged' | 'applied' (activation report) | 'consent' (delta lines; retry with accept_capabilities)
 *  | 'scan' (verdict + findings; caution may retry with force, dangerous never) | 'failed' (message).
 */
export function classifyUpdate(result = {}) {
  const r = result && typeof result === 'object' ? result : {};
  const name = String(r.name || '');
  if (r.ok === true && r.unchanged === true) return { kind: 'unchanged', name, warnings: list(r.warnings).map(String) };
  if (r.ok === true) return { kind: 'applied', name, sha: String(r.sha || ''), activation: activationModel(r), restartRequired: r.restart_required === true };
  if (r.consent_required === true) {
    const deltaLines = list(r.delta_lines).map(String);
    return { kind: 'consent', name, sha: String(r.sha || ''), deltaLines, message: String(r.error || '') };
  }
  if (r.scan_blocked === true) {
    const verdict = String(r.scan_verdict || '').toLowerCase() === 'caution' ? 'caution' : 'dangerous';
    const findings = list(r.scan_findings).filter((f) => f && typeof f === 'object').map((f) => ({
      severity: String(f.severity || ''), category: String(f.category || f.pattern_id || ''), file: String(f.file || ''),
      line: f.line === undefined || f.line === null ? null : Number(f.line), description: String(f.description || ''),
    }));
    return { kind: 'scan', name, verdict, findings, message: String(r.error || ''), retry: verdict === 'caution' };
  }
  return { kind: 'failed', name, message: String(r.error || '') };
}

/** The Update all summary: rows by status plus skipped (with why) and the number already current. */
export function updateAllSummary(result = {}) {
  const r = result && typeof result === 'object' ? result : {};
  const rows = list(r.results).filter((row) => row && typeof row === 'object').map((row) => ({ name: String(row.name || ''), status: String(row.status || ''), detail: String(row.detail || '') }));
  const pick = (status) => rows.filter((row) => row.status === status);
  const skipped = list(r.skipped).filter((row) => row && typeof row === 'object').map((row) => ({ name: String(row.name || ''), reason: String(row.reason || '') }));
  const current = Number.isFinite(Number(r.current)) ? Number(r.current) : 0;
  const summary = { updated: pick('updated'), failed: pick('failed'), needsReview: pick('needs_review'), current, skipped, other: rows.filter((row) => !['updated', 'failed', 'needs_review', 'current'].includes(row.status)) };
  summary.current += pick('current').length;
  summary.nothingToDo = !summary.updated.length && !summary.failed.length && !summary.needsReview.length;
  return summary;
}

// ---------------------------------------------------------------------------------------------------------------
// Installed rows

/** One installed plugin row (AgentPluginRow, methods_tools.py:1646-1724) in the page's shape. */
export function normalizeInstalled(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const status = String(r.status || '');
  const source = String(r.source || 'user');
  return {
    name: String(r.name || ''),
    key: String(r.key || r.name || ''),
    version: String(r.version || ''),
    description: String(r.description || ''),
    source,
    bundled: source === 'bundled',
    status,
    on: status === 'enabled',
    neverEnabled: status === 'not enabled',
    portable: r.portable === true,
    hasDesktopHalf: r.has_desktop_half === true,
    settings: (Array.isArray(r.settings_schema) ? r.settings_schema : []).filter((f) => f && typeof f === 'object' && f.key),
    servers: (Array.isArray(r.servers) ? r.servers : []).filter((s) => s && typeof s === 'object').map((s) => ({ name: String(s.name || ''), state: String(s.state || 'unknown'), sentence: String(s.sentence || '') })),
    tools: list(r.tools).map(String),
    catalogName: r.catalog_name ? String(r.catalog_name) : '',
    catalogTier: r.catalog_tier ? String(r.catalog_tier) : '',
    installedSha: r.installed_sha ? String(r.installed_sha) : '',
    catalogSha: r.catalog_sha ? String(r.catalog_sha) : '',
    catalogVersion: r.catalog_version ? String(r.catalog_version) : '',
    updateAvailable: r.update_available === true,
    updateTarget: r.update_target ? String(r.update_target) : '',
    pinnedSha: r.pinned_sha ? String(r.pinned_sha) : '',
  };
}

/** Where an installed plugin came from: 'catalog' | 'pinned' | 'git' | 'bundled' | 'local'. */
export function installedOrigin(row) {
  if (row.bundled) return 'bundled';
  if (row.pinnedSha) return 'pinned';
  if (row.catalogName) return 'catalog';
  if (row.updateTarget || row.installedSha) return 'git';
  return 'local';
}

/** Can Capiz offer Update for this row? (pinned and bundled installs cannot be updated from here). */
export function canUpdate(row) {
  return !row.bundled && !row.pinnedSha && row.updateAvailable;
}

/** Server state → status dot tone ('connected' ok; app/endpoint problems warn; unsupported/missing danger). */
export function serverTone(state) {
  const value = String(state || '');
  if (value === 'connected') return 'ok';
  if (['missing_app', 'unsupported_gpu', 'version_too_old'].includes(value)) return 'danger';
  if (value === 'unknown' || !value) return 'neutral';
  return 'warn';
}

/** Settings schema field → kit.schemaForm field (secrets keep only is_set; values never prefilled for secrets). */
export function settingsFields(schema) {
  return (Array.isArray(schema) ? schema : []).filter((f) => f && f.key).map((f) => {
    const type = String(f.type || 'string').toLowerCase();
    const base = { key: String(f.key), label: String(f.label || f.key), help: String(f.description || ''), required: f.required === true };
    // Market saves a secret by replacing it (a cleared key would need its own remove call): no Clear button.
    if (type === 'secret') return { ...base, type: 'secret', env: String(f.env || ''), is_set: f.has_value === true, clearable: false };
    if (type === 'enum') return { ...base, type: 'enum', options: (Array.isArray(f.choices) ? f.choices : []).map(String), value: f.value ?? f.default ?? '' };
    if (type === 'boolean') return { ...base, type: 'boolean', value: Boolean(f.value ?? f.default) };
    if (type === 'number') return { ...base, type: 'number', value: f.value ?? f.default ?? '' };
    if (type === 'json') return { ...base, type: 'json', value: f.value ?? f.default ?? null };
    return { ...base, type: 'string', value: f.value ?? f.default ?? '' };
  });
}

/** Which env variables a settings save writes through PUT /api/env (secret field key → env name, typed values only). */
export function secretWrites(fields, changedSecrets) {
  const out = [];
  for (const field of Array.isArray(fields) ? fields : []) {
    if (field.type !== 'secret' || !field.env) continue;
    const value = changedSecrets?.[field.key];
    if (typeof value === 'string' && value.length) out.push({ env: field.env, value });
  }
  return out;
}
