// Capiz › Agents: pure logic (no DOM, no gateway). Node tests: tests/stage2/agents/tests/logic.test.mjs.
// Shapes: analysis/stage2/routines-agents.md §3-4 (Hermes 1.0.7).
//   - mergeRoster: GET /api/profiles rows (model, provider, gateway_running; the RPC fills them only for the socket's
//     own agent, K8) + profiles.list rows (last chat, worker and Bot Chat sessions, has_avatar, ui_meta revisions)
//     + the served names from identify → one roster in Hermes' order (default first, then by name);
//   - validateName: the profile-name rule (HA/hermes_constants.py:470, reserved names HA/hermes_cli/profiles.py:281);
//   - attentionItems: what needs the user (no model, not served yet, setup problems, routines that need attention,
//     an unfinished delete), most serious first;
//   - counts copied from the Skills and Tools pages so the Overview shows the same numbers they do;
//   - model menu items, approval modes, helper-model and Mixture-of-Agents summaries.
// Stage 3 (T2 s3-card): the name rule is the shared `validateAgentName` (lib/agent-identity-write.mjs, also used by the
// agent card); roster rows keep the identity keys of ui_meta for `kit.agentAvatar`; model menu items carry friendly
// titles with the raw id and provider as their subtitle (DESIGN-3 §10.2); the Capiz flags (`flagOn`).

import { validateAgentName, AGENT_NAME_RE, RESERVED_AGENT_NAMES } from '../../../lib/agent-identity-write.mjs';

export const NAME_RE = AGENT_NAME_RE;
export const RESERVED_NAMES = RESERVED_AGENT_NAMES;
export const DETAIL_TABS = Object.freeze(['overview', 'instructions', 'model', 'abilities', 'advanced']);
export const OVERDUE_MS = 15 * 60 * 1000;

const text = (value) => (value === null || value === undefined ? '' : String(value));
const clean = (value) => text(value).trim();

/** Epoch ms from an ISO string, epoch seconds or ms; NaN when unreadable. */
export function toMs(value) {
  if (value === null || value === undefined || value === '') return Number.NaN;
  if (typeof value === 'number') return Number.isFinite(value) ? (Math.abs(value) < 1e11 ? value * 1000 : value) : Number.NaN;
  const raw = String(value).trim();
  if (/^-?\d+(\.\d+)?$/.test(raw)) return toMs(Number(raw));
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function sessionOf(value) {
  if (!value || typeof value !== 'object') return null;
  const id = clean(value.id || value.resolved_id);
  if (!id) return null;
  return {
    id,
    title: clean(value.title || value.root_title),
    preview: clean(value.preview),
    lastActive: toMs(value.last_active ?? value.started_at),
    messageCount: Number.isFinite(Number(value.message_count)) ? Number(value.message_count) : null,
    source: clean(value.source),
  };
}

function servedList(served) {
  return (Array.isArray(served) ? served : []).map(clean).filter(Boolean);
}

/**
 * One roster from the two reads. rest: GET /api/profiles payload (or null when it failed); rpc: profiles.list payload
 * (or null); served: identify's served names ([] when unknown); active: the agent new chats use. Returns rows:
 * { name, isDefault, isActive, model, provider, description, displayName, botTitle, color, hasAvatar, path,
 *   skillCount, hasAlias, running, served, status: 'running'|'starting', lastSession, workerSession, botChat }.
 * Hermes' order (default first, then by name); agents only the RPC knows about are added in its order.
 */
export function mergeRoster(rest, rpc, { served = [], active = '' } = {}) {
  const restRows = Array.isArray(rest?.profiles) ? rest.profiles : (Array.isArray(rest) ? rest : []);
  const rpcRows = Array.isArray(rpc?.profiles) ? rpc.profiles : (Array.isArray(rpc) ? rpc : []);
  const servedNames = servedList(served);
  const byRpc = new Map();
  for (const row of rpcRows) {
    const name = clean(row?.name);
    if (name && !byRpc.has(name)) byRpc.set(name, row);
  }
  const names = [];
  for (const row of restRows) {
    const name = clean(row?.name);
    if (name && !names.includes(name)) names.push(name);
  }
  for (const name of byRpc.keys()) if (!names.includes(name)) names.push(name);
  const activeName = clean(active);
  const rows = names.map((name) => {
    const r = restRows.find((row) => clean(row?.name) === name) || null;
    const p = byRpc.get(name) || null;
    const pick = (key) => {
      const fromRest = clean(r?.[key]);
      return fromRest || clean(p?.[key]);
    };
    const uiMeta = (r?.ui_meta && typeof r.ui_meta === 'object' ? r.ui_meta : null) || (p?.ui_meta && typeof p.ui_meta === 'object' ? p.ui_meta : null) || {};
    const bots = uiMeta['hermes-bots'] && typeof uiMeta['hermes-bots'] === 'object' ? uiMeta['hermes-bots'] : {};
    const isServed = servedNames.length ? servedNames.includes(name) : true;
    const running = r ? r.gateway_running !== false : true;
    const skillRest = Number(r?.skill_count);
    const skillRpc = Number(p?.skill_count);
    return {
      name,
      isDefault: name === 'default' || r?.is_default === true || p?.is_default === true,
      isActive: Boolean(activeName) && name === activeName,
      model: pick('model'),
      provider: pick('provider'),
      description: pick('description'),
      displayName: pick('display_name'),
      botTitle: clean(r?.bot_title) || clean(bots.title),
      color: /^#[0-9a-f]{3,8}$/i.test(clean(bots.color)) ? clean(bots.color) : '',
      hasAvatar: p ? p.has_avatar === true : null,
      path: pick('path'),
      skillCount: Number.isFinite(skillRest) && skillRest > 0 ? skillRest : (Number.isFinite(skillRpc) && skillRpc > 0 ? skillRpc : null),
      hasAlias: r?.has_alias === true,
      running,
      served: isServed,
      status: running && isServed ? 'running' : 'starting',
      lastSession: sessionOf(p?.last_session),
      workerSession: sessionOf(p?.worker_session),
      botChat: sessionOf(p?.canonical_session),
      revisions: p?.ui_meta_revisions && typeof p.ui_meta_revisions === 'object' ? { ...p.ui_meta_revisions } : {},
      uiMeta: identityMeta(uiMeta),
    };
  });
  return rows;
}

/** Only the identity keys of an agent's ui_meta (hermes-bots, hermes-studio), as plain objects; the rest stays out. */
function identityMeta(uiMeta) {
  const out = {};
  for (const key of ['hermes-bots', 'hermes-studio']) {
    const value = uiMeta?.[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) out[key] = { ...value };
  }
  return out;
}

/** A roster row as the identity code reads profiles.list rows (for `__hsTeam.pictureOf`). */
export function identityRow(row) {
  return {
    name: clean(row?.name),
    display_name: clean(row?.displayName),
    has_avatar: row?.hasAvatar === true,
    ui_meta: row?.uiMeta && typeof row.uiMeta === 'object' ? row.uiMeta : {},
  };
}

/** A Capiz flag (hs.studio.flags.*): a stored boolean wins; otherwise on (DESIGN-3 §16.2). */
export function flagOn(stored) {
  return typeof stored === 'boolean' ? stored : true;
}

/** The unfinished deletes GET /api/profiles reports ([{name, message}]). */
export function unfinishedDeletes(rest) {
  const list = Array.isArray(rest?.unfinished_deletes) ? rest.unfinished_deletes : [];
  return list.map((item) => ({ name: clean(item?.name), message: clean(item?.message), path: clean(item?.path) })).filter((item) => item.name);
}

/** The agent to select: the wanted one if listed, else the previous selection, the scope agent, the active one, the first. */
export function pickSelection(rows, { wanted = '', previous = '', scope = '', active = '' } = {}) {
  const names = (Array.isArray(rows) ? rows : []).map((row) => row.name);
  for (const candidate of [wanted, previous, scope, active, 'default']) {
    const name = clean(candidate);
    if (name && names.includes(name)) return name;
  }
  return names[0] || '';
}

/**
 * Check a new agent name (or a rename). Returns { ok, code, suggestion }. Codes: empty, too_long, uppercase (the same
 * name in lower case would pass; suggestion holds it), pattern, reserved, exists, same.
 */
export function validateName(raw, { existing = [], current = '' } = {}) {
  const name = text(raw).trim();
  if (name && current && name === current) return { ok: false, code: 'same' };
  return validateAgentName(name, (Array.isArray(existing) ? existing : []).map((item) => text(item).trim()));
}

// ---------------------------------------------------------------------------------------------------------------
// Routines: the attention rule copied from pages/routines/store.mjs statusOf (cross-page rule: copy, never import).
// failed / not delivered / overdue (> 15 min past next_run_at, not paused or finished); a running routine never counts.

const RUNNING_EXEC = new Set(['claimed', 'running']);

/** The display name of a routine row (a leading "[bot:<x>]" tag dropped; else the first words of the prompt). */
export function routineName(raw = {}) {
  const name = text(raw.name).replace(/^\s*\[bot:[^\]]*\]\s*/i, '').trim();
  if (name) return name;
  const prompt = text(raw.prompt).trim();
  if (prompt) return prompt.length > 50 ? `${prompt.slice(0, 50).trim()}…` : prompt;
  const skills = Array.isArray(raw.skills) ? raw.skills.filter(Boolean) : [];
  if (skills.length) return String(skills[0]);
  return text(raw.skill || raw.script);
}

/** 'failed' | 'delivery' | 'overdue' | null for one GET /api/cron/jobs row. */
export function routineAttention(raw = {}, now = Date.now()) {
  const latest = raw.latest_execution && typeof raw.latest_execution === 'object' ? raw.latest_execution : null;
  const running = Boolean(raw.live_execution) || (latest ? RUNNING_EXEC.has(text(latest.status)) : false);
  if (running) return null;
  const lastStatus = text(raw.last_status);
  const failed = latest ? text(latest.status) === 'failed' : (lastStatus === 'error' || Boolean(raw.last_error));
  const outcome = latest ? latest.delivery_outcome : undefined;
  const delivery = outcome === null || outcome === undefined
    ? (lastStatus === 'delivery_failed' || Boolean(raw.last_delivery_error))
    : outcome === 'failed';
  const state = text(raw.state) || (raw.enabled === false ? 'paused' : 'scheduled');
  const finished = state === 'completed';
  const paused = !finished && (state === 'paused' || raw.enabled === false);
  const next = toMs(raw.next_run_at);
  const overdue = !paused && !finished && Number.isFinite(next) && now - next > OVERDUE_MS;
  return failed ? 'failed' : delivery ? 'delivery' : overdue ? 'overdue' : null;
}

/** Routine counts for one agent: { total, attention, items: [{ id, key, name, reason, error }] }. */
export function routineSummary(rows, profile = '', now = Date.now()) {
  const list = Array.isArray(rows) ? rows : [];
  const items = [];
  for (const raw of list) {
    const reason = routineAttention(raw, now);
    if (!reason) continue;
    const id = clean(raw.id);
    const owner = clean(raw.profile || raw.profile_name || profile) || 'default';
    const latest = raw.latest_execution && typeof raw.latest_execution === 'object' ? raw.latest_execution : null;
    const error = reason === 'failed' ? clean(latest?.error ?? raw.last_error) : reason === 'delivery' ? clean(raw.last_delivery_error) : '';
    items.push({ id, key: id ? `${owner}/${id}` : '', name: routineName(raw), reason, error });
  }
  return { total: list.length, attention: items.length, items };
}

// ---------------------------------------------------------------------------------------------------------------
// Skills and Tools counts, copied from pages/skills/model.mjs (skillCounts) and pages/tools/model.mjs (counts), so the
// Overview shows exactly what those pages show.

/** `hermes-agent` can never be turned off (the Skills page counts it as on). */
const ESSENTIAL_SKILLS = ['hermes-agent'];

/** GET /api/skills rows → { total, on }. */
export function skillCounts(payload) {
  const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.skills) ? payload.skills : []);
  const rows = list.filter((row) => row && clean(row.name));
  return {
    total: rows.length,
    on: rows.filter((row) => ESSENTIAL_SKILLS.includes(clean(row.name)) || row.enabled !== false).length,
  };
}

/** profiles.describe skills ([{name, enabled}]) → { total, on } (the fallback when /api/skills can't be read). */
export function describedSkillCounts(describe) {
  const list = Array.isArray(describe?.skills) ? describe.skills.filter((row) => row && clean(row.name)) : [];
  return { total: list.length, on: list.filter((row) => row.enabled !== false).length };
}

/** Toolsets the Tools page never lists (its HIDDEN list). */
export const HIDDEN_TOOLSETS = Object.freeze(['discord', 'discord_admin', 'yuanbao', 'context_engine', 'moa']);

/** GET /api/tools/toolsets rows → { ready (on and set up), total, on, needsSetup } over the rows the Tools page shows. */
export function toolCounts(payload) {
  const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.toolsets) ? payload.toolsets : []);
  const seen = new Set();
  const rows = [];
  for (const raw of list) {
    const name = clean(raw?.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    if (HIDDEN_TOOLSETS.includes(name)) continue;
    rows.push({ name, enabled: raw.enabled === true, configured: raw.configured !== false });
  }
  return {
    ready: rows.filter((row) => row.enabled && row.configured).length,
    total: rows.length,
    on: rows.filter((row) => row.enabled).length,
    needsSetup: rows.filter((row) => row.enabled && !row.configured).length,
  };
}

/** The enabled toolset names a describe or toolsets payload lists, for the Abilities summary. */
export function enabledToolNames(payload) {
  const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.toolsets) ? payload.toolsets : []);
  return list.filter((row) => row && row.enabled === true && clean(row.name) && !HIDDEN_TOOLSETS.includes(clean(row.name)))
    .map((row) => ({ name: clean(row.name), label: cleanLabel(row.label, row.name), configured: row.configured !== false }));
}

/** Drop a leading emoji token the way Hermes' GUI labels do. */
export function cleanLabel(label, fallback = '') {
  const value = clean(label);
  const parts = value.split(/\s+/);
  if (parts.length > 1 && !/[A-Za-z0-9]/.test(parts[0])) return parts.slice(1).join(' ').trim();
  return value || clean(fallback);
}

/** mcp.servers.list → [{ name, enabled }] (null when it couldn't be read). */
export function mcpServers(payload) {
  if (!payload || !Array.isArray(payload.servers)) return null;
  return payload.servers.map((row) => ({ name: clean(row?.name), enabled: row?.enabled !== false })).filter((row) => row.name);
}

// ---------------------------------------------------------------------------------------------------------------
// Attention

const SEVERITY = { unfinished_delete: 0, not_running: 1, no_model: 2, config_error: 3, routine: 4, config_warning: 5 };

/**
 * What needs the user for one agent, most serious first. row: a mergeRoster row; routines: routineSummary (or null);
 * issues: [{severity, message, hint}] (or null); unfinished: [{name, message}].
 * Items: { kind, severity: 'danger'|'warn', … }.
 */
export function attentionItems({ row = null, routines = null, issues = null, unfinished = [] } = {}) {
  const items = [];
  if (!row) return items;
  for (const item of Array.isArray(unfinished) ? unfinished : []) {
    if (item.name === row.name) items.push({ kind: 'unfinished_delete', severity: 'danger', message: item.message });
  }
  if (row.status === 'starting') items.push({ kind: 'not_running', severity: 'warn' });
  if (!clean(row.model) || !clean(row.provider)) items.push({ kind: 'no_model', severity: 'warn' });
  const list = Array.isArray(issues) ? issues : [];
  const errors = list.filter((issue) => clean(issue?.severity).toLowerCase() === 'error');
  const warnings = list.filter((issue) => clean(issue?.severity).toLowerCase() !== 'error');
  if (errors.length) items.push({ kind: 'config_error', severity: 'danger', count: errors.length, message: clean(errors[0].message) });
  for (const job of routines?.items || []) items.push({ kind: 'routine', severity: job.reason === 'failed' ? 'danger' : 'warn', job });
  if (warnings.length) items.push({ kind: 'config_warning', severity: 'warn', count: warnings.length, message: clean(warnings[0].message) });
  return items.sort((a, b) => (SEVERITY[a.kind] ?? 9) - (SEVERITY[b.kind] ?? 9));
}

// ---------------------------------------------------------------------------------------------------------------
// Model

/** The value the model pop-up uses for one model of one provider. */
export function modelKey(provider, model) {
  return `${clean(provider)}\u0001${clean(model)}`;
}

export function parseModelKey(key) {
  const [provider = '', ...rest] = text(key).split('\u0001');
  return { provider, model: rest.join('\u0001') };
}

/**
 * model.options → { current: key|'', groups: [{ slug, name, ready, warning, models: [{ key, model, featured }] }] }.
 * Providers that can't be used (not signed in, no models) are listed with ready:false and no models.
 */
export function modelGroups(payload, { model = '', provider = '' } = {}) {
  const rows = Array.isArray(payload?.providers) ? payload.providers : [];
  const curModel = clean(model || payload?.model);
  const curProvider = clean(provider || payload?.provider);
  const groups = [];
  for (const row of rows) {
    const slug = clean(row?.slug);
    if (!slug) continue;
    const featured = Array.isArray(row.featured_models) ? row.featured_models.map(clean) : [];
    const unavailable = new Set(Array.isArray(row.unavailable_models) ? row.unavailable_models.map(clean) : []);
    const models = (Array.isArray(row.models) ? row.models : []).map(clean).filter((name) => name && !unavailable.has(name));
    const ready = row.authenticated !== false && models.length > 0;
    groups.push({
      slug,
      name: clean(row.name) || slug,
      ready,
      warning: clean(row.warning),
      custom: row.is_user_defined === true,
      models: ready ? models.map((name) => ({ key: modelKey(slug, name), model: name, featured: featured.includes(name) })) : [],
    });
  }
  const current = curModel ? modelKey(curProvider, curModel) : '';
  return { current, groups };
}

/** Pop-up items (headers per provider) for kit.popup; the current model gets the check. */
export function modelMenuItems(groups, { notReadyLabel = (name) => name, modelName = null } = {}) {
  const items = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    if (items.length) items.push({ separator: true });
    items.push({ id: `h:${group.slug}`, title: group.name, header: true });
    if (!group.ready) {
      items.push({ id: `x:${group.slug}`, title: notReadyLabel(group.name, group.warning), enabled: false });
      continue;
    }
    for (const entry of group.models) {
      if (typeof modelName !== 'function') { items.push({ id: entry.key, title: entry.model }); continue; }
      // DESIGN-3 §10.2: the friendly name as the title, "{raw id} · {provider}" as the subtitle; the key is unchanged.
      let title = entry.model;
      try { title = clean(modelName(entry.model)) || entry.model; } catch { title = entry.model; }
      items.push({ id: entry.key, title, subtitle: `${entry.model} · ${group.name}` });
    }
  }
  return items;
}

/** A provider slug → a readable name, from the catalog when known. */
export function providerName(slug, groups = []) {
  const key = clean(slug);
  const known = (Array.isArray(groups) ? groups : []).find((group) => group.slug === key);
  if (known) return known.name;
  const builtin = { anthropic: 'Anthropic', openrouter: 'OpenRouter', openai: 'OpenAI', nous: 'Nous Portal', custom: 'Custom endpoint', local: 'Local', ollama: 'Ollama', google: 'Google', gemini: 'Gemini', xai: 'xAI', auto: 'Automatic' };
  return builtin[key.toLowerCase()] || key;
}

/** profiles.configure's answer for a model change → { status: 'saved'|'confirm'|'refused', message }. */
export function modelSaveOutcome(answer) {
  if (answer?.confirm_required) return { status: 'confirm', message: clean(answer.confirm_message) };
  if (answer?.applied?.model === true) return { status: 'saved', message: '' };
  return { status: 'refused', message: clean(answer?.message || answer?.error) };
}

// ---------------------------------------------------------------------------------------------------------------
// Settings: approvals, helper models, Mixture of Agents

export const APPROVAL_MODES = Object.freeze(['manual', 'smart', 'off']);

/** The approval-mode choices: the schema's options when it lists them, else Hermes' three. */
export function approvalOptions(schema) {
  const field = schema?.fields?.['approvals.mode'];
  const raw = Array.isArray(field?.options) ? field.options : APPROVAL_MODES;
  const out = [];
  for (const option of raw) {
    const id = clean(option && typeof option === 'object' ? (option.value ?? option.id) : option);
    if (id && !out.includes(id)) out.push(id);
  }
  return out.length ? out : [...APPROVAL_MODES];
}

/** The agent's approval mode from GET /api/config (manual when unset). */
export function approvalMode(config) {
  const mode = clean(config?.approvals?.mode);
  return mode || 'manual';
}

/** The memory summary from GET /api/memory + the config's memory section: { provider, notes }. */
export function memorySummary(memory, config) {
  const provider = clean(memory?.active);
  const section = config?.memory && typeof config.memory === 'object' ? config.memory : {};
  const notes = section.memory_enabled !== false || section.user_profile_enabled !== false;
  return { provider, notes };
}

/** One readable name for a memory provider id. */
export function memoryProviderName(id) {
  const key = clean(id);
  const known = { hindsight: 'Hindsight', honcho: 'Honcho', mem0: 'Mem0', supermemory: 'Supermemory', holographic: 'Holographic', openviking: 'OpenViking', retaindb: 'RetainDB', byterover: 'ByteRover' };
  return known[key.toLowerCase()] || (key ? key.charAt(0).toUpperCase() + key.slice(1) : '');
}

export const AUX_SLOTS = Object.freeze(['vision', 'compression', 'approval', 'mcp', 'title_generation', 'review', 'voice_chat',
  'triage_specifier', 'kanban_decomposer', 'profile_describer', 'curator']);

/**
 * GET /api/model/auxiliary → rows { task, builtin, label, plugin, mode: 'auto'|'main'|'pinned'|'inherit', provider,
 * model, baseUrl, inheritFrom }. 'auto' = Hermes picks; 'pinned' = a provider/model set for this task.
 */
export function helperRows(payload) {
  const tasks = Array.isArray(payload?.tasks) ? payload.tasks : [];
  return tasks.map((row) => {
    const task = clean(row?.task);
    const provider = clean(row?.provider);
    const model = clean(row?.model);
    const baseUrl = clean(row?.base_url);
    const inheritFrom = clean(row?.inherit_from);
    let mode = 'auto';
    if (inheritFrom && (!provider || provider === 'auto') && !model) mode = 'inherit';
    else if (provider === 'main') mode = 'main';
    else if ((provider && provider !== 'auto') || model) mode = 'pinned';
    return { task, builtin: AUX_SLOTS.includes(task), label: clean(row?.label), hint: clean(row?.hint), plugin: clean(row?.plugin), mode, provider, model, baseUrl, inheritFrom };
  }).filter((row) => row.task);
}

/** GET /api/model/moa → { configured, presets: [names], defaultPreset, references: [{provider, model}], aggregator }. */
export function moaSummary(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const presets = payload.presets && typeof payload.presets === 'object' ? Object.keys(payload.presets) : [];
  const defaultPreset = clean(payload.default_preset) || presets[0] || '';
  const chosen = (payload.presets && payload.presets[defaultPreset]) || payload;
  const refs = (Array.isArray(chosen?.reference_models) ? chosen.reference_models : [])
    .filter((ref) => ref && ref.enabled !== false)
    .map((ref) => ({ provider: clean(ref.provider), model: clean(ref.model) }))
    .filter((ref) => ref.model);
  const agg = chosen?.aggregator && typeof chosen.aggregator === 'object' ? { provider: clean(chosen.aggregator.provider), model: clean(chosen.aggregator.model) } : null;
  // Hermes answers its built-in defaults when the agent's config has no moa section (one preset named "default").
  const configured = !(presets.length <= 1 && (presets[0] || 'default') === 'default' && !clean(payload.active_preset));
  return { configured, presets, defaultPreset, activePreset: clean(payload.active_preset), references: refs, aggregator: agg?.model ? agg : null };
}

/** The setup command line (or the fallback Hermes prints for the agent). */
export function setupCommand(payload, name) {
  const command = clean(payload?.command);
  if (command) return command;
  return name === 'default' ? 'hermes setup' : `${clean(name)} setup`;
}

/** config issues → [{ severity: 'error'|'warning', message, hint }] (null when unreadable). */
export function normaliseIssues(payload) {
  if (!payload || !Array.isArray(payload.issues)) return null;
  return payload.issues.map((issue) => ({
    severity: clean(issue?.severity).toLowerCase() === 'error' ? 'error' : 'warning',
    message: clean(issue?.message),
    hint: clean(issue?.hint),
  })).filter((issue) => issue.message);
}

/** The SOUL text from GET /api/profiles/{n}/soul: { content, exists }. */
export function soulOf(payload) {
  return { content: text(payload?.content), exists: payload?.exists !== false && Boolean(payload) };
}

/** True when two SOUL texts differ beyond line-ending and trailing-space noise. */
export function soulChanged(a, b) {
  const norm = (value) => text(value).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n+$/, '');
  return norm(a) !== norm(b);
}

/** The read-only tier allows a call that needs `need` ('A', 'B1', 'B2'). Not read-only → always. */
export function tierAllows(readOnly, tier, need) {
  if (!readOnly) return true;
  const order = { A: 0, B1: 1, B2: 2 };
  return (order[tier] ?? 0) >= (order[need] ?? 0);
}

/** A friendly name for a 4062 create refusal type ('exists' | 'name' | 'source' | 'other'). */
export function createRefusalKind(error) {
  const type = clean(error?.detail?.type || error?.data?.type);
  const message = clean(error?.fullMessage ?? error?.message).toLowerCase();
  if (type === 'FileExistsError' || /already exists/.test(message)) return 'exists';
  if (type === 'FileNotFoundError' || /does not exist|not found/.test(message)) return 'source';
  if (type === 'ValueError' || /name|reserved|invalid/.test(message)) return 'name';
  return 'other';
}
