// Capiz: pure model for Connections › MCP servers (P-mcp). No DOM, no network: node-tested in
// tests/stage2/mcp/tests/. Shapes follow analysis/stage2/connections.md §3 (Hermes 1.0.7):
//   mcp.servers.list   → {servers:[{name, transport, url, command, args, env:[KEY], auth, oauth_tokens_present,
//                          enabled, tools:{include?|exclude?}|null, source:'config'|'plugin', plugin, description?}]}
//   mcp.servers.status → {servers:[{name, transport, tools:int, connected, disabled, status, needs_auth, source,
//                          plugin}], checked_at}  (status: connected|disabled|connecting|failed|lazy|configured)

/** Merge the list and status reads into one row per server (list order; status may be null when its read failed). */
export function mergeServers(list, status) {
  const rows = Array.isArray(list?.servers) ? list.servers : [];
  const live = new Map((Array.isArray(status?.servers) ? status.servers : []).map((row) => [String(row?.name ?? ''), row]));
  return rows.filter((row) => row && typeof row.name === 'string' && row.name).map((row) => {
    const plugin = row.source === 'plugin' || row.plugin ? String(row.plugin || '') || null : null;
    return {
      name: row.name,
      transport: row.transport === 'http' || row.transport === 'stdio' ? row.transport : (row.url ? 'http' : row.command ? 'stdio' : 'unknown'),
      url: typeof row.url === 'string' && row.url ? row.url : null,
      command: typeof row.command === 'string' && row.command ? row.command : null,
      args: Array.isArray(row.args) ? row.args.map((arg) => String(arg)) : [],
      env: Array.isArray(row.env) ? row.env.map((key) => String(key)) : (row.env && typeof row.env === 'object' ? Object.keys(row.env) : []),
      auth: typeof row.auth === 'string' && row.auth ? row.auth : null,
      tokens: typeof row.oauth_tokens_present === 'boolean' ? row.oauth_tokens_present : null,
      enabled: row.enabled !== false,
      tools: normalizeFilter(row.tools),
      source: plugin ? 'plugin' : 'config',
      plugin,
      description: typeof row.description === 'string' ? row.description : '',
      live: live.get(row.name) || null,
    };
  });
}

/** Just the include/exclude part of a server's `tools` block (other keys, like prompts:false, are not filters). */
export function normalizeFilter(tools) {
  if (!tools || typeof tools !== 'object') return null;
  if (Array.isArray(tools.include)) return { include: tools.include.map(String) };
  if (Array.isArray(tools.exclude) && tools.exclude.length) return { exclude: tools.exclude.map(String) };
  return null;
}

/**
 * The status shown for a row: { key, tone, pulse, count }. `stale` marks a status read that failed (the last known
 * live row is kept, dimmed, as "Status unknown"; DESIGN §6.17).
 * Keys: connected, connecting, needsSignIn, signedInPending, failed, lazy, configured, off, offPending, unknown.
 */
export function statusInfo(row, { stale = false } = {}) {
  const live = row?.live || null;
  if (stale && live === null) return { key: 'unknown', tone: 'neutral', pulse: false, count: 0 };
  if (stale) return { key: 'unknown', tone: 'neutral', pulse: false, count: 0, last: statusInfo(row).key };
  const enabled = row?.enabled !== false;
  const state = live ? String(live.status || '') : '';
  const running = state === 'connected' || state === 'connecting' || state === 'lazy' || live?.connected === true;
  if (!enabled) return { key: running ? 'offPending' : 'off', tone: 'neutral', pulse: false, count: 0 };
  if (!live) return { key: 'configured', tone: 'neutral', pulse: false, count: 0 };
  if (state === 'connected' || live.connected === true) return { key: 'connected', tone: 'ok', pulse: false, count: Number(live.tools) || 0 };
  if (state === 'connecting') return { key: 'connecting', tone: 'accent', pulse: true, count: 0 };
  if (state === 'failed') {
    const needsAuth = live.needs_auth === true || (row.auth === 'oauth' && row.tokens === false);
    if (needsAuth && row.tokens === true) return { key: 'signedInPending', tone: 'accent', pulse: false, count: 0 };
    if (needsAuth) return { key: 'needsSignIn', tone: 'warn', pulse: false, count: 0 };
    return { key: 'failed', tone: 'danger', pulse: false, count: 0 };
  }
  if (state === 'lazy') return { key: 'lazy', tone: 'neutral', pulse: false, count: Number(live.tools) || 0 };
  // 'disabled' while the saved switch says on: the status read raced a switch-on; it starts at the next apply.
  return { key: 'configured', tone: 'neutral', pulse: false, count: 0 };
}

/** The strings key for a status key (strings.mjs). */
export function statusStringKey(key) {
  return {
    connected: 'statusConnected', connecting: 'statusConnecting', needsSignIn: 'statusNeedsSignIn',
    signedInPending: 'statusSignedInPending', failed: 'statusFailed', lazy: 'statusLazy', configured: 'statusConfigured',
    off: 'statusOff', offPending: 'statusOffPending', unknown: 'statusUnknown',
  }[key] || 'statusUnknown';
}

/** True while the live state still differs from the saved settings (Hermes applies it at the next reconcile). */
export function waitingToApply(rows) {
  return (Array.isArray(rows) ? rows : []).some((row) => {
    const key = statusInfo(row).key;
    return key === 'configured' || key === 'offPending' || key === 'signedInPending';
  });
}

/** Whether any row is mid-connect (the page polls faster then). */
export function anyConnecting(rows) {
  return (Array.isArray(rows) ? rows : []).some((row) => statusInfo(row).key === 'connecting');
}

/** Counts for the header and the harness. */
export function countRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const keys = list.map((row) => statusInfo(row).key);
  return {
    servers: list.length,
    config: list.filter((row) => row.source === 'config').length,
    plugin: list.filter((row) => row.source === 'plugin').length,
    connected: keys.filter((key) => key === 'connected').length,
    connecting: keys.filter((key) => key === 'connecting').length,
    needsSignIn: keys.filter((key) => key === 'needsSignIn').length,
    failed: keys.filter((key) => key === 'failed').length,
    off: keys.filter((key) => key === 'off' || key === 'offPending').length,
  };
}

/** A command line for display (arguments with spaces or quotes are quoted). */
export function commandLine(row) {
  if (!row?.command) return '';
  return [row.command, ...(row.args || [])].map(quoteArg).join(' ');
}

function quoteArg(value) {
  const text = String(value ?? '');
  if (text === '') return "''";
  if (!/[\s'"\\$`]/.test(text)) return text;
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** The second line of a row: where the server lives (the kind word comes from strings). */
export function targetText(row) {
  if (row?.transport === 'http' && row.url) return displayUrl(row.url);
  if (row?.command) return commandLine(row);
  return '';
}

/** A URL without its scheme and without any query or userinfo (the list never shows secrets). */
export function displayUrl(url) {
  try {
    const parsed = new URL(String(url));
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return `${parsed.host}${path}`;
  } catch {
    return String(url || '').replace(/^[a-z]+:\/\//i, '').split(/[?#]/)[0];
  }
}

/** Client-side search over name, command/URL, plugin and description. */
export function filterRows(rows, query) {
  const q = String(query || '').trim().toLowerCase();
  const list = Array.isArray(rows) ? rows : [];
  if (!q) return list;
  return list.filter((row) => [row.name, row.url, row.command, (row.args || []).join(' '), row.plugin, row.description]
    .some((part) => typeof part === 'string' && part.toLowerCase().includes(q)));
}

// ---------------------------------------------------------------------------------------------------------------
// Tool switches (PUT /api/mcp/servers/{name}/tools; include wins over exclude, `{}` clears, `include: []` = none)

/** Whether a tool is on under a filter. */
export function toolOn(filter, tool) {
  const f = normalizeFilter(filter);
  if (f?.include) return f.include.includes(tool);
  if (f?.exclude) return !f.exclude.includes(tool);
  return true;
}

/**
 * The body for PUT …/tools after switching one tool. `allTools` = every tool the server offers (from a test).
 * Keeps the filter's style: an include list stays an include list (cleared once it covers every tool), an exclude
 * list (or no filter) becomes an exclude list (cleared once empty). Names in the filter that the server no longer
 * offers are kept, so a switch never silently widens or narrows other tools.
 */
export function nextToolFilter(filter, allTools, tool, on) {
  const f = normalizeFilter(filter);
  const all = [...new Set((Array.isArray(allTools) ? allTools : []).map(String))];
  if (f?.include) {
    const list = f.include.filter((name) => name !== tool);
    if (on) list.push(tool);
    const ordered = [...all.filter((name) => list.includes(name)), ...list.filter((name) => !all.includes(name))];
    const unique = [...new Set(ordered)];
    if (all.length && all.every((name) => unique.includes(name)) && unique.every((name) => all.includes(name))) return {};
    return { include: unique };
  }
  const exclude = (f?.exclude || []).filter((name) => name !== tool);
  if (!on) exclude.push(tool);
  const unique = [...new Set(exclude)];
  return unique.length ? { exclude: unique } : {};
}

/** {on, total} for a tool list under a filter. */
export function toolCounts(filter, allTools) {
  const all = Array.isArray(allTools) ? allTools.map((tool) => (typeof tool === 'string' ? tool : tool?.name)).filter(Boolean) : [];
  return { on: all.filter((name) => toolOn(filter, name)).length, total: all.length };
}

/** A short description of a filter for the details list: { key, count, names }. */
export function filterSummary(filter) {
  const f = normalizeFilter(filter);
  if (!f) return { key: 'filterAll', count: 0, names: [] };
  if (f.include) return f.include.length ? { key: 'filterOnly', count: f.include.length, names: f.include } : { key: 'filterNone', count: 0, names: [] };
  return { key: 'filterHidden', count: f.exclude.length, names: f.exclude };
}

/** What a tool's annotations say it does: 'read' | 'write' | 'destructive' | null (unknown). */
export function toolKind(tool) {
  const notes = tool?.annotations;
  if (!notes || typeof notes !== 'object') return null;
  if (notes.destructiveHint === true) return 'destructive';
  if (notes.readOnlyHint === true) return 'read';
  if (notes.readOnlyHint === false) return 'write';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Messages and names

/** A server message for display: one paragraph, without the quotes Python adds around a KeyError's text. */
export function cleanMessage(error) {
  let text = String(error?.fullMessage ?? error?.message ?? error ?? '').trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1);
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'") && !text.slice(1, -1).includes("'")) text = text.slice(1, -1);
  return text.split(/\n\s*\n/)[0].trim();
}

/**
 * True when a write or test failed because the server no longer exists: REST 404, or the legacy RPC 4064
 * "server 'x' not found" (the API client files a bare 4064 under 'scope', since it also means an unknown agent).
 */
export function isGone(error) {
  if (error?.kind === 'not_found') return true;
  return Number(error?.code) === 4064 && /server\b.*\bnot found/i.test(String(error?.message || ''));
}

/** The servers named by reload.mcp's `mcp_servers_unavailable` refusal (data.detail "…did not connect: a, b"). */
export function unavailableNames(error) {
  const detail = String(error?.detail?.detail ?? '');
  const match = /did not connect:\s*(.+)$/i.exec(detail);
  if (!match) return [];
  return match[1].split(',').map((name) => name.trim()).filter(Boolean);
}

/** True for reload.mcp's "nothing took effect and a server failed" refusal. */
export function isUnavailableRefusal(error) {
  return Number(error?.code) === 4001 && (error?.reason === 'mcp_servers_unavailable' || error?.detail?.reason === 'mcp_servers_unavailable' || String(error?.message || '') === 'mcp_servers_unavailable');
}

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Hermes' default .env name for a server's key (HA/hermes_cli/mcp_config.py 311-314). */
export function defaultKeyVar(name) {
  return `MCP_${String(name || '').toUpperCase().replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '')}_API_KEY`;
}

/**
 * Split an argument string like a shell does for plain words and quotes (no expansion): whitespace separates,
 * '…' keeps everything literal, "…" allows \" and \\, a backslash outside quotes escapes the next character.
 * Returns { args, error } where error is 'unclosed' when a quote is left open.
 */
export function splitArgs(text) {
  const input = String(text ?? '');
  const args = [];
  let current = '';
  let has = false;
  let quote = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote === "'") {
      if (ch === "'") quote = null; else current += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === '\\' && (input[i + 1] === '"' || input[i + 1] === '\\')) { current += input[i + 1]; i += 1; }
      else current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; has = true; continue; }
    if (ch === '\\' && i + 1 < input.length) { current += input[i + 1]; i += 1; has = true; continue; }
    if (/\s/.test(ch)) {
      if (has) { args.push(current); current = ''; has = false; }
      continue;
    }
    current += ch;
    has = true;
  }
  if (quote) return { args: [], error: 'unclosed' };
  if (has) args.push(current);
  return { args, error: null };
}
