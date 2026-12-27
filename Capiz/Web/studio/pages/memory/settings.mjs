// Capiz › Memory › Settings (DESIGN §6.5 "Settings", BUILD-PLAN §7 P-memory). Three groups for one agent:
//   Built-in memory — the MEMORY.md / USER.md layer switches (PUT /api/config?profile= with only
//                     {memory: {memory_enabled | user_profile_enabled}}; 1.0.7 deep-merges a partial body,
//                     HA/hermes_cli/web_routers/config_env.py update_config) and the character limits.
//   Memory provider — the active provider's declared settings (GET/PUT /api/memory/providers/<name>/config
//                     ?surface=declared; values are sent as strings, only changed keys, a blank secret keeps the
//                     saved one; saving activates the provider), "Install dependencies…" behind a confirm
//                     (POST …/setup, one long synchronous call, 600 s), the OAuth row only when …/oauth/status does
//                     not answer 404, and the other installed providers in the inspector.
//   Skill curator   — state, Pause/Resume (PUT /api/curator/paused) and "Run now…" behind a confirm
//                     (POST /api/curator/run, then GET /api/actions/curator-run/status every 1.2 s, ≤ 240 polls,
//                     with the log live in an Activity sheet).
// Read-only test: every read here is Tier A; every write control is disabled with the read-only reason.
//
// No imports but the unsaved-changes registry (studio/dirty.mjs, pure): everything else comes through `env` (index.mjs),
// so the pure helpers load in node for the logic tests.
// Stage 3 (D1 s3-adopt, DESIGN-3 §10.1): while a provider form (inline or in the inspector) has changes, the tab is on
// the unsaved-changes list ("Memory: The provider form for <agent> isn't saved."); Review… brings the form back and
// focuses the first changed field. Typing survives a re-render of the tab (show, refresh): the form's unsaved values
// are carried into the rebuilt form for the same agent and provider until they are saved or the agent changes.

import { dirty as dirtyRegistry } from '../../dirty.mjs';

// ---------------------------------------------------------------------------------------------------------------
// Pure helpers

/** 1.0.7's truthy strings for a declared bool field (HA/utils: is_truthy_value). */
export function isTruthy(value) {
  if (value === true) return true;
  return ['1', 'true', 'yes', 'on', 'y'].includes(String(value ?? '').trim().toLowerCase());
}

/** Provider status → { tone, key } for the status badge (Desktop's mapping: ready ok, needs_config warn, else danger).
 *  live-A3: Hermes 1.0.7 answers `unavailable` for three different things (web_server_memory.py
 *  _memory_provider_status): missing dependencies (`setup.dependencies_installed === false`), a provider parked by
 *  `plugins.disabled`, and a provider whose own availability check fails. Only the first is "Software missing"; the
 *  others read "Not loading" (no install action). Pass the whole row to tell them apart. */
export function providerStatus(status, row = null) {
  switch (status) {
    case 'ready': return { tone: 'ok', key: 'statusReady' };
    case 'needs_config': return { tone: 'warn', key: 'statusNeedsConfig' };
    case 'unavailable':
      return row && row.setup && row.setup.dependencies_installed !== false
        ? { tone: 'warn', key: 'statusNotLoading' }
        : { tone: 'danger', key: 'statusUnavailable' };
    case 'missing': return { tone: 'danger', key: 'statusMissing' };
    default: return { tone: 'neutral', key: 'statusUnknown' };
  }
}

/** The form's starting string for a declared field (values arrive as strings; a bool shows its truthiness). */
export function fieldInitial(field) {
  const kind = String(field?.kind || 'text');
  const raw = field?.value;
  if (kind === 'bool') return isTruthy(raw) ? 'true' : 'false';
  if (kind === 'secret') return '';
  if (kind === 'select') {
    const value = raw === undefined || raw === null ? '' : String(raw);
    const options = Array.isArray(field?.options) ? field.options : [];
    if (value || !options.length) return value;
    return String(options[0]?.value ?? '');
  }
  return raw === undefined || raw === null ? '' : String(raw);
}

/**
 * The body values for PUT …/config?surface=declared: changed non-secret fields as strings (1.0.7 coerces each
 * submitted string by kind; a bool is "true"/"false"), plus each secret the user typed. A blank secret is never sent
 * (it would be read as "keep"), so nothing can be cleared by accident.
 */
export function changedValues(fields, current = {}) {
  const out = {};
  for (const field of Array.isArray(fields) ? fields : []) {
    if (!field || typeof field.key !== 'string') continue;
    const key = field.key;
    if (!(key in current)) continue;
    const value = current[key] === undefined || current[key] === null ? '' : String(current[key]);
    if (field.kind === 'secret') {
      if (value.trim()) out[key] = value.trim();
      continue;
    }
    if (value !== fieldInitial(field)) out[key] = value;
  }
  return out;
}

/**
 * The form's starting values: each declared field's initial string, then a carried-over draft (unsaved typing from the
 * previous render of the same form) for keys the schema still declares. Exported for the node tests.
 */
export function formStart(fields, draft = null) {
  const current = {};
  const carry = draft && typeof draft === 'object' ? draft : null;
  for (const field of Array.isArray(fields) ? fields : []) {
    if (!field || typeof field.key !== 'string') continue;
    current[field.key] = fieldInitial(field);
    if (carry && Object.prototype.hasOwnProperty.call(carry, field.key)) current[field.key] = String(carry[field.key] ?? '');
  }
  return current;
}

/** DESIGN-3 §10.1: a provider form holds unsaved work when Save would send something (changed values or a typed secret). */
export function providerFormDirty(fields, current) {
  return Object.keys(changedValues(fields, current)).length > 0;
}

/** A field key named in a Hermes 400 message ("Invalid value for 'mode'"), when it is one of `keys`. */
export function fieldKeyFromMessage(message, keys = []) {
  const match = /'([^']+)'/.exec(String(message || ''));
  return match && keys.includes(match[1]) ? match[1] : null;
}

/** running (an action is going) › off (curator.enabled false) › paused › active. */
export function curatorState(curator, running = false) {
  if (running) return 'running';
  if (!curator) return 'unknown';
  if (curator.enabled === false) return 'off';
  if (curator.paused) return 'paused';
  return 'active';
}

/** What "Install dependencies…" will do: packages and the install commands of external tools. */
export function setupPlan(setup) {
  const packages = Array.isArray(setup?.pip_dependencies) ? setup.pip_dependencies.map(String).filter(Boolean) : [];
  const commands = (Array.isArray(setup?.external_dependencies) ? setup.external_dependencies : [])
    .map((dep) => String(dep?.install || '').trim()).filter(Boolean);
  return { packages, commands, needed: setup?.dependencies_installed === false };
}

/** OAuth status payload → idle | pending | connected | error (Desktop reads {state, connected, auth, detail}). */
export function oauthState(status) {
  if (!status || status.unsupported) return 'unsupported';
  if (status.connected === true || status.state === 'connected') return 'connected';
  if (status.state === 'pending') return 'pending';
  if (status.state === 'error') return 'error';
  return 'idle';
}

/** The text lines of a setup answer's results for the log (never the values of secrets; Hermes sends none). */
export function setupLines(result) {
  const lines = [];
  for (const row of Array.isArray(result?.results) ? result.results : []) {
    lines.push(`${row?.status ?? '?'} · ${row?.kind ?? ''} · ${row?.name ?? ''}${row?.command ? ` · ${row.command}` : ''}`);
    for (const stream of ['stdout', 'stderr']) {
      const text = String(row?.[stream] || '').trim();
      if (text) lines.push(...text.split('\n').slice(-20).map((line) => `  ${line}`));
    }
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------------------------
// Provider form (declared surface)

const abortLike = (error) => Boolean(error) && (error.name === 'AbortError' || error.kind === 'aborted');


function providerForm(env, schema, { onDirty, draft = null } = {}) {
  const { kit, t } = env;
  const h = kit.h;
  const fields = Array.isArray(schema?.fields) ? schema.fields.filter((field) => field && typeof field.key === 'string') : [];
  const entries = new Map();
  const current = formStart(fields, draft);
  const dirty = () => onDirty?.();

  function makeField(def) {
    const kind = String(def.kind || 'text');
    const help = [def.description, def.info].filter(Boolean).join(' ');
    let control;
    if (kind === 'select') {
      const items = (Array.isArray(def.options) ? def.options : []).map((option) => ({ id: String(option?.value ?? ''), title: String(option?.label ?? option?.value ?? '') }));
      control = kit.popup({ label: def.label || def.key, items, value: current[def.key] || undefined, ariaLabel: def.label || def.key, onChange: (id) => { current[def.key] = String(id); dirty(); } });
    } else if (kind === 'bool') {
      control = kit.toggle({ checked: current[def.key] === 'true', label: def.label || def.key, onChange: (next) => { current[def.key] = next ? 'true' : 'false'; dirty(); } });
    } else if (kind === 'secret') {
      control = kit.secretInput({ isSet: false, placeholder: def.is_set ? t('providerSecretKeep') : (def.placeholder || t('providerSecretNew')) });
      if (current[def.key]) control.input.value = current[def.key]; // a carried-over draft (never prefilled from Hermes)
      control.input.addEventListener('input', () => { current[def.key] = control.value; dirty(); });
    } else if (kind === 'json') {
      control = kit.textInput({ value: current[def.key], mono: true, multiline: true, rows: 3, placeholder: def.placeholder || '', onInput: (value) => { current[def.key] = value; dirty(); } });
    } else {
      control = kit.textInput({ value: current[def.key], placeholder: def.placeholder || '', onInput: (value) => { current[def.key] = value; dirty(); } });
      if (kind === 'number') control.el.setAttribute('inputmode', 'decimal');
    }
    const fieldHandle = kit.field({ label: def.label || def.key, help, control });
    if (kind === 'bool') fieldHandle.el.classList.add('is-inline');
    fieldHandle.el.classList.add(`is-${kind}`);
    fieldHandle.el.dataset.key = def.key;
    entries.set(def.key, { def, control, field: fieldHandle });
    return fieldHandle.el;
  }

  const inline = fields.filter((field) => field.inline);
  const more = fields.filter((field) => !field.inline);
  const primary = inline.length ? inline : more.splice(0, more.length);
  const grid = h('div', { class: 'hs-mem-prov-fields' }, ...primary.map(makeField));
  const parts = [grid];
  if (more.length) {
    const groups = [];
    for (const field of more) {
      const name = String(field.group || '');
      let group = groups.find((item) => item.name === name);
      if (!group) { group = { name, fields: [] }; groups.push(group); }
      group.fields.push(field);
    }
    const inner = groups.map((group) => h('div', { class: 'hs-mem-prov-group' },
      group.name ? h('p', { class: 'hs-mem-prov-group-title', text: group.name }) : null,
      h('div', { class: 'hs-mem-prov-fields' }, ...group.fields.map(makeField))));
    // The shared chevron line icon instead of the browser's ▶ marker (DESIGN §5.7, integ-matrix-a).
    parts.push(h('details', { class: 'hs-mem-prov-more' }, h('summary', {}, h('span', { class: 'hs-mem-prov-more-chev', attrs: { 'aria-hidden': 'true' } }, kit.icon('chevron-right', { size: 10 })), h('span', { text: t('providerMoreSettings') })), ...inner));
  }
  const el = h('div', { class: 'hs-mem-prov-form' }, ...parts);
  return {
    el,
    fields,
    values: () => changedValues(fields, current),
    dirty: () => providerFormDirty(fields, current),
    /** The first field Save would send (for Review… in the unsaved-changes alert). */
    firstChanged() {
      const keys = Object.keys(changedValues(fields, current));
      return keys.length ? entries.get(keys[0]) || null : null;
    },
    setError(key, text) { entries.get(key)?.field.setError(text); },
    clearErrors() { for (const entry of entries.values()) entry.field.setError(null); },
    setDisabled(on, reason = '') {
      for (const entry of entries.values()) entry.control.setDisabled?.(on, reason);
    },
    openMoreFor(key) {
      const node = entries.get(key)?.field.el;
      const details = node?.closest?.('details');
      if (details) details.open = true;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The Settings tab

export function mountSettings(pane, env) {
  const { ctx, kit, t, fmt, frame } = env;
  const h = kit.h;
  const state = {
    profile: null,
    loaded: false,
    loading: false,
    error: null,
    errors: {},
    at: 0,
    token: 0,
    memory: null,
    config: null,
    curator: null,
    action: null,
    schemas: new Map(),
    oauth: new Map(),
    visible: false,
    stale: false,
    drafts: new Map(), // provider name → unsaved values of its form (carried across re-renders; this agent only)
    forms: new Map(),  // provider name → the form on screen or in the inspector
  };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const markReady = () => { resolveReady?.(); resolveReady = null; };
  const root = h('div', { class: 'hs-mem-settings' });
  pane.append(root);
  const task = createCuratorTask();

  // ---- Unsaved changes (DESIGN-3 §10.1) ----------------------------------------------------------------------
  const liveDirtyForms = () => [...state.forms.entries()].filter(([, form]) => form.el.isConnected && form.dirty());
  const settingsDirty = () => !ctx.readOnly && liveDirtyForms().length > 0;
  function focusDirtyForm() {
    const [name, form] = liveDirtyForms()[0] || [];
    const entry = form?.firstChanged();
    if (!entry) return false;
    form.openMoreFor(entry.def.key);
    const target = entry.field.el.querySelector('input:not([disabled]), textarea:not([disabled]), button:not([disabled])');
    target?.scrollIntoView?.({ block: 'center' });
    target?.focus?.({ preventScroll: true });
    void name;
    return Boolean(target);
  }
  let unregisterDirty = () => false;
  function registerDirty(agent) {
    try {
      unregisterDirty = dirtyRegistry.register({
        id: 'memory.settings.provider',
        label: t('unsavedProvider', { agent: kit.cleanText(agent, 24) }),
        where: t('unsavedWhere'),
        isDirty: settingsDirty,
        focus: () => {
          const here = globalThis.__hsStudio?.current?.();
          if (here?.page === 'memory' && env.currentTab() === 'settings' && focusDirtyForm()) return;
          // Leaving and coming back re-renders the tab; the drafts carry the typing into the rebuilt forms. Focus waits
          // for that load, and is checked once more in case a re-render replaced the field it landed on.
          void Promise.resolve(ctx.router?.go?.('memory', { tab: 'settings' })).finally(() => {
            let tries = 0;
            const inForm = () => { const a = globalThis.document?.activeElement; return Boolean(a?.isConnected && a.closest?.('.hs-mem-prov-form')); };
            const again = () => {
              tries += 1;
              if (!state.loading && focusDirtyForm()) {
                setTimeout(() => { if (!inForm() && tries < 25) again(); }, 300);
                return;
              }
              if (tries < 25) setTimeout(again, 120);
            };
            setTimeout(again, 120);
          });
        },
      });
    } catch { /* the registry is full or unavailable: nothing else changes */ }
  }

  function header() {
    if (env.currentTab() !== 'settings') return;
    frame.setSubtitle(t('settingsSubtitle', { agent: env.profile() }));
    frame.setFreshness(state.loading && state.loaded ? 'updating' : (state.at ? new Date(state.at) : null));
  }

  async function load({ force = false, quiet = false, inspector = false } = {}) {
    const profile = env.profile();
    if (profile !== state.profile) {
      state.profile = profile;
      state.loaded = false;
      state.error = null;
      state.errors = {};
      state.schemas = new Map();
      state.oauth = new Map();
      state.drafts = new Map(); // unsaved typing belongs to the agent it was typed for
      state.forms = new Map();
      registerDirty(profile);
    }
    const token = ++state.token;
    state.loading = true;
    if (!state.loaded && !quiet) root.replaceChildren(kit.skeleton({ kind: 'group', count: 3 }));
    header();
    const names = ['memory', 'config', 'curator', 'action'];
    const results = await Promise.allSettled(names.map((name) => env.data.get(name, { force })));
    if (token !== state.token || profile !== env.profile()) return;
    state.loading = false;
    const errors = {};
    results.forEach((result, i) => { if (result.status === 'rejected') errors[names[i]] = result.reason; });
    if (Object.values(errors).some(abortLike)) { header(); return; }
    state.errors = errors;
    if (errors.memory && errors.config && errors.curator) {
      state.error = errors.memory;
      if (!state.loaded) root.replaceChildren(kit.errorState({ error: state.error, onRetry: () => { void load({ force: true }); } }));
      header();
      markReady();
      return;
    }
    state.memory = results[0].status === 'fulfilled' ? results[0].value : null;
    state.config = results[1].status === 'fulfilled' ? results[1].value : null;
    state.curator = results[2].status === 'fulfilled' ? results[2].value : null;
    state.action = results[3].status === 'fulfilled' ? results[3].value : null;
    if (force) { state.schemas = new Map(); state.oauth = new Map(); }
    state.error = null;
    state.loaded = true;
    state.at = Date.now();
    if (state.action?.running && !task.active()) task.attach();
    render();
    if (inspector) refreshInspector();
    header();
    markReady();
  }

  // ---- Built-in memory -------------------------------------------------------------------------------------

  function layersGroup() {
    const agent = env.profile();
    const mem = state.config?.memory || {};
    const limits = env.readLimits(state.config);
    const makeToggle = (key, checked) => {
      const toggle = kit.toggle({
        checked,
        label: key === 'memory_enabled' ? t('layerMemory') : t('layerUser'),
        disabled: !state.config,
        onChange: async (next) => {
          // A managed-install 409 arrives as a refusal (api.mjs), so the switch's roll-back toast says so.
          await ctx.api.rest('/api/config', { method: 'PUT', profile: agent, body: { config: { memory: { [key]: next } } } });
          if (state.config?.memory) state.config.memory[key] = next;
          env.data.invalidate('config');
          env.markStale('notes');
        },
      });
      kit.disableForReadOnly(toggle);
      return toggle;
    };
    const rows = [
      kit.row({ id: 'layer-memory', leading: 'memory', title: t('layerMemory'), subtitle: t('layerMemoryText'), accessory: makeToggle('memory_enabled', mem.memory_enabled !== false) }),
      kit.row({ id: 'layer-user', leading: 'person', title: t('layerUser'), subtitle: t('layerUserText'), accessory: makeToggle('user_profile_enabled', mem.user_profile_enabled !== false) }),
      kit.row({ id: 'limits', kv: true, title: t('limitsRow'), meta: t('limitsValue', { memory: fmt.num(limits.memory), user: fmt.num(limits.user) }) }),
    ];
    const group = kit.insetGroup({ title: t('layersTitle'), rows, footer: limits.writeApproval ? t('layersFooterApproval') : t('layersFooter') });
    if (state.errors.config) group.setFooter(env.kit.errorTitle(state.errors.config));
    return group.el;
  }

  // ---- Provider ------------------------------------------------------------------------------------------------

  const label = (name) => state.schemas.get(name)?.value?.label || env.providerLabel(name);

  function statusBadge(row) {
    const s = providerStatus(row?.status, row);
    return kit.badge({ text: t(s.key), tone: s.tone, dot: true });
  }

  function providerHead(row, active) {
    const docs = state.schemas.get(row.name)?.value?.docs_url;
    const docsButton = docs && /^https:\/\//i.test(docs)
      ? kit.button({ label: t('providerDocs'), kind: 'plain', size: 'small', icon: 'external', onClick: () => { globalThis.HSNative?.call?.('shell.openExternal', { url: docs })?.catch?.(() => {}); } })
      : null;
    const docsSlot = h('span', { class: 'hs-mem-prov-docs' }, docsButton?.el || null);
    return h('div', { class: 'hs-mem-prov-head' },
      kit.monogram(label(row.name), { id: row.name, size: 32 }),
      h('div', { class: 'hs-mem-prov-titles' },
        h('div', { class: 'hs-mem-prov-name-row' }, h('strong', { class: 'hs-mem-prov-name', text: label(row.name) }), statusBadge(row), active ? kit.badge({ text: t('providerActive'), tone: 'accent' }) : null),
        row.description ? h('p', { class: 'hs-mem-prov-desc', text: row.description }) : null,
        docsSlot));
  }

  /** The full panel for one provider (inline for the active one, in the inspector for the others). */
  function providerPanel(row, { active }) {
    const agent = env.profile();
    const name = row.name;
    const panel = h('div', { class: ['hs-mem-prov', active && 'is-active'], dataset: { provider: name } });
    const parts = [providerHead(row, active)];
    const plan = setupPlan(row.setup);
    if (row.status === 'missing') {
      const useBuiltin = kit.button({ label: t('providerUseBuiltin'), kind: 'secondary', size: 'small', onClick: () => { void useBuiltinOnly(row); } });
      kit.disableForReadOnly(useBuiltin);
      parts.push(kit.infoCallout({ tone: 'danger', title: t('providerMissingTitle', { provider: label(name) }), text: t('providerMissingText', { provider: label(name), agent }), action: useBuiltin }));
      panel.replaceChildren(...parts);
      return panel;
    }
    if (plan.needed || (row.status === 'unavailable' && !row.setup)) {
      const install = kit.button({ label: t('depsInstall'), kind: 'secondary', size: 'small', icon: 'download', onClick: () => { void installDependencies(row); } });
      kit.disableForReadOnly(install);
      parts.push(kit.infoCallout({ tone: 'warn', title: t('providerUnavailableTitle', { provider: label(name) }), text: t('providerUnavailableText'), action: install }));
    } else if (row.status === 'unavailable') {
      // live-A3: dependencies are installed, yet Hermes reports it can't run (parked by plugins.disabled, or its own
      // availability check failed). No install button: installing would change nothing.
      parts.push(kit.infoCallout({ tone: 'warn', title: t('providerNotLoadingTitle', { provider: label(name) }), text: t('providerNotLoadingText', { provider: label(name) }) }));
    } else if (row.status === 'needs_config') {
      parts.push(kit.infoCallout({ tone: 'warn', text: t('providerNeedsConfigText') }));
    }
    const oauthSlot = h('div', { class: 'hs-mem-prov-oauth' });
    const formSlot = h('div', { class: 'hs-mem-prov-formslot' }, kit.skeleton({ kind: 'rows', count: 3 }));
    parts.push(oauthSlot, formSlot);
    panel.replaceChildren(...parts);
    void fillOauth(row, oauthSlot);
    void fillForm(row, formSlot, { active });
    return panel;
  }

  async function cached(map, key, fetcher) {
    const hit = map.get(key);
    if (hit?.value !== undefined) return hit.value;
    if (hit?.promise) return hit.promise;
    const promise = fetcher().then((value) => { map.set(key, { value }); return value; }, (error) => { map.delete(key); throw error; });
    map.set(key, { promise });
    return promise;
  }

  async function fillForm(row, slot, { active }) {
    const name = row.name;
    const profile = env.profile();
    let schema;
    try {
      schema = await cached(state.schemas, name, () => env.data.get(`provider:${name}`));
    } catch (error) {
      if (abortLike(error) || profile !== env.profile()) return;
      slot.replaceChildren(kit.errorState({ error, onRetry: () => { state.schemas.delete(name); env.data.invalidate(`provider:${name}`); slot.replaceChildren(kit.skeleton({ kind: 'rows', count: 3 })); void fillForm(row, slot, { active }); } }));
      return;
    }
    if (!slot.isConnected || profile !== env.profile()) return;
    env.noteProviderLabel?.(name, schema?.label);
    // The head shows the label; refresh it once the declared label is known.
    const head = slot.parentElement?.querySelector('.hs-mem-prov-name');
    if (head) head.textContent = label(name);
    const docsSlot = slot.parentElement?.querySelector('.hs-mem-prov-docs');
    const docs = typeof schema?.docs_url === 'string' ? schema.docs_url : '';
    if (docsSlot && !docsSlot.childNodes.length && /^https:\/\//i.test(docs)) {
      docsSlot.append(kit.button({ label: t('providerDocs'), kind: 'plain', size: 'small', icon: 'external', onClick: () => { globalThis.HSNative?.call?.('shell.openExternal', { url: docs })?.catch?.(() => {}); } }).el);
    }
    const fields = Array.isArray(schema?.fields) ? schema.fields : [];
    if (!fields.length) {
      slot.replaceChildren(h('p', { class: 'hs-mem-prov-none', text: t('providerNoFields', { provider: label(name) }) }));
      return;
    }
    let save;
    const draft = state.drafts.get(name) || null;
    const form = providerForm(env, schema, {
      draft,
      onDirty: () => {
        form.clearErrors();
        const values = form.values();
        save?.setDisabled(!Object.keys(values).length);
        if (Object.keys(values).length) state.drafts.set(name, values); else state.drafts.delete(name);
        dirtyRegistry.touch();
      },
    });
    state.forms.set(name, form);
    save = kit.button({ label: t('providerSave'), kind: 'primary', disabled: !form.dirty(), onClick: () => { void saveProvider(row, form, save, { active }); } });
    if (ctx.readOnly) {
      form.setDisabled(true, kit.readOnlyReason());
      kit.disableForReadOnly(save);
    }
    const note = h('p', { class: 'hs-mem-prov-note', text: active ? t('providerSaveActive') : t('providerSaveActivates', { provider: label(name) }) });
    slot.replaceChildren(form.el, h('div', { class: 'hs-mem-prov-actions' }, save.el, note));
  }

  async function saveProvider(row, form, save, { active }) {
    const name = row.name;
    const agent = env.profile();
    const values = form.values();
    if (!Object.keys(values).length) return;
    save.setBusy(true);
    try {
      await ctx.api.rest(`/api/memory/providers/${encodeURIComponent(name)}/config`, { method: 'PUT', profile: agent, query: { surface: 'declared' }, body: { values } });
    } catch (error) {
      save.setBusy(false);
      if (abortLike(error)) return;
      const message = error?.fullMessage ?? error?.message ?? '';
      const key = fieldKeyFromMessage(message, form.fields.map((field) => field.key));
      if (key) { form.openMoreFor(key); form.setError(key, message); }
      ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: message });
      return;
    }
    save.setBusy(false);
    state.drafts.delete(name);
    if (state.forms.get(name) === form) state.forms.delete(name);
    dirtyRegistry.touch();
    ctx.toast({ kind: 'success', title: t('providerSaved', { provider: label(name) }), detail: active ? t('providerSaveActive') : t('providerSavedActivated', { provider: label(name), agent }) });
    state.schemas.delete(name);
    env.data.invalidate('memory', 'config', `provider:${name}`);
    env.markStale('notes');
    await load({ force: false, quiet: true, inspector: true });
  }

  async function fillOauth(row, slot) {
    const name = row.name;
    const profile = env.profile();
    let status;
    try {
      status = await cached(state.oauth, name, () => env.data.get(`oauth:${name}`));
    } catch (error) {
      if (abortLike(error)) return;
      status = { unsupported: true }; // Desktop hides the row when the status read fails
    }
    if (!slot.isConnected || profile !== env.profile()) return;
    const s = oauthState(status);
    if (s === 'unsupported') { slot.replaceChildren(); return; }
    const text = s === 'connected'
      ? (status?.auth === 'apikey' ? t('oauthConnectedKey') : status?.auth === 'oauth' ? t('oauthConnectedOauth') : t('oauthConnected'))
      : s === 'pending' ? t('oauthPending') : s === 'error' ? t('oauthError') : t('oauthIdle');
    const tone = s === 'connected' ? 'ok' : s === 'error' ? 'danger' : s === 'pending' ? 'warn' : 'neutral';
    const connect = kit.button({ label: s === 'connected' ? t('oauthReconnect') : t('oauthConnect'), kind: 'secondary', size: 'small', onClick: () => { void connectOauth(row); } });
    kit.disableForReadOnly(connect);
    const detail = s === 'error' && status?.detail ? ` · ${String(status.detail)}` : '';
    const rowEl = kit.row({ id: `oauth-${name}`, leading: 'key', title: t('oauthRow'), subtitle: kit.statusDot({ tone, pulse: s === 'pending', label: `${text}${detail}` }), accessory: connect });
    slot.replaceChildren(h('div', { class: 'hs-mem-prov-oauth-list' }, rowEl.el));
  }

  async function connectOauth(row) {
    if (ctx.readOnly) return;
    const name = row.name;
    const agent = env.profile();
    const controller = new AbortController();
    const phase = h('p', { class: 'hs-mem-oauth-phase' }, kit.spinner({ size: 12 }), h('span', { text: t('oauthSheetWaiting') }));
    const body = h('div', { class: 'hs-mem-oauth' },
      h('p', { text: t('oauthSheetText', { provider: label(name) }) }),
      h('p', { class: 'hs-mem-oauth-net' }, kit.icon('globe', { size: 12 }), h('span', { text: t('oauthSheetNetwork', { provider: label(name) }) })),
      phase);
    const sheet = kit.sheet({
      title: t('oauthSheetTitle', { provider: label(name) }),
      size: 'small',
      body,
      actions: [{ id: 'stop', label: t('oauthStop'), kind: 'cancel' }],
      onDismiss: () => controller.abort(),
    });
    sheet.result.then(() => controller.abort());
    const finish = (tone, title, detail) => {
      phase.replaceChildren(kit.infoCallout({ tone, title, text: detail || '' }));
      sheet.setActionLabel('stop', ctx.common('close'));
    };
    try {
      await ctx.api.rest(`/api/memory/providers/${encodeURIComponent(name)}/oauth/start`, { method: 'POST', profile: agent });
    } catch (error) {
      if (abortLike(error)) return;
      finish('danger', kit.errorTitle(error), error?.fullMessage ?? error?.message ?? '');
      return;
    }
    // Poll every 1.5 s for up to 120 s (Desktop's cadence); pending keeps polling.
    const started = Date.now();
    while (!controller.signal.aborted && Date.now() - started < 120_000) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (controller.signal.aborted) return;
      let status;
      try {
        status = await ctx.api.rest(`/api/memory/providers/${encodeURIComponent(name)}/oauth/status`, { profile: agent, signal: controller.signal });
      } catch (error) {
        if (abortLike(error)) return;
        continue;
      }
      const s = oauthState(status);
      if (s === 'connected') {
        sheet.close(null);
        ctx.toast({ kind: 'success', title: t('oauthDoneToast', { provider: label(name) }) });
        state.oauth.delete(name);
        state.schemas.delete(name);
        env.data.invalidate('memory', `oauth:${name}`, `provider:${name}`);
        await load({ quiet: true, inspector: true });
        return;
      }
      if (s === 'error') {
        finish('danger', t('oauthError'), status?.detail ? String(status.detail) : '');
        state.oauth.delete(name);
        env.data.invalidate(`oauth:${name}`);
        return;
      }
    }
    if (!controller.signal.aborted) finish('warn', t('oauthTimeout'), t('oauthTimeoutDetail'));
  }

  async function installDependencies(row) {
    if (ctx.readOnly) return;
    const name = row.name;
    const agent = env.profile();
    const plan = setupPlan(row.setup);
    const bullets = [
      ...plan.packages.map((pkg) => t('depsPackage', { name: pkg })),
      ...plan.commands.map((command) => t('depsCommand', { command })),
    ];
    const ok = await kit.confirm({ title: t('depsTitle', { provider: label(name) }), message: t('depsMessage', { agent }), bullets, scope: t('depsNetwork'), confirmLabel: t('depsConfirm'), tone: 'primary' });
    if (!ok) return;
    let hidden = false;
    const activity = kit.activity({
      title: t('depsActivity', { provider: label(name) }),
      log: true,
      phases: [{ afterMs: 0, text: t('depsPhaseStart') }, { afterMs: 2500, text: t('depsPhasePackages') }, { afterMs: 60_000, text: t('depsPhaseLong') }],
      onHide: () => { hidden = true; env.activity.set('deps', t('depsActivity', { provider: label(name) })); },
    });
    env.activity.set('deps', t('depsActivity', { provider: label(name) }));
    let result;
    try {
      result = await ctx.api.rest(`/api/memory/providers/${encodeURIComponent(name)}/setup`, { method: 'POST', profile: agent, body: {}, timeoutMs: 600_000 });
    } catch (error) {
      env.activity.clear('deps');
      if (abortLike(error)) return;
      if (hidden) ctx.toast({ kind: 'error', title: t('depsFailed'), detail: error?.fullMessage ?? error?.message ?? '' });
      else activity.fail(error);
      return;
    } finally {
      env.data.invalidate('memory');
    }
    env.activity.clear('deps');
    const lines = setupLines(result);
    if (result?.ok) {
      if (hidden) ctx.toast({ kind: 'success', title: t('depsDone', { provider: label(name) }), detail: t('depsDoneDetail') });
      else activity.done({ ok: true, title: t('depsDone', { provider: label(name) }), detail: t('depsDoneDetail') });
    } else {
      activity.replaceLines(lines);
      if (hidden) ctx.toast({ kind: 'error', title: t('depsFailed'), detail: t('depsFailedDetail') });
      else activity.done({ ok: false, title: t('depsFailed'), detail: t('depsFailedDetail') });
    }
    await load({ quiet: true, inspector: true });
  }

  async function useBuiltinOnly(row) {
    if (ctx.readOnly) return;
    const agent = env.profile();
    const ok = await kit.confirm({ title: t('providerUseBuiltinTitle', { agent }), message: t('providerUseBuiltinMessage', { agent, provider: label(row.name) }), confirmLabel: t('providerUseBuiltinConfirm'), tone: 'primary' });
    if (!ok) return;
    try {
      await ctx.api.rest('/api/memory/provider', { method: 'PUT', profile: agent, body: { provider: '' } });
    } catch (error) {
      if (abortLike(error)) return;
      ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.fullMessage ?? error?.message ?? '' });
      return;
    }
    ctx.toast({ kind: 'success', title: t('providerUsingBuiltin', { agent }) });
    env.data.invalidate('memory', 'config');
    env.markStale('notes');
    await load({ quiet: true, inspector: true });
  }

  function openInspector(row) {
    state.inspectorProvider = row.name;
    env.inspector.open(providerPanel(row, { active: false }), { title: t('providerInspectorTitle'), onClose: () => { state.inspectorProvider = null; } });
  }

  /** After a provider write: show the provider's new state in the inspector, or close it once it became active. */
  function refreshInspector() {
    const name = state.inspectorProvider;
    if (!name || !env.inspector.isOpen()) return;
    const providers = Array.isArray(state.memory?.providers) ? state.memory.providers : [];
    const row = providers.find((item) => item.name === name);
    if (!row || row.name === state.memory?.active) { env.inspector.close(); return; }
    openInspector(row);
  }

  let otherRows = {};
  function providerGroups() {
    otherRows = {};
    const agent = env.profile();
    const providers = Array.isArray(state.memory?.providers) ? state.memory.providers.filter((row) => row && typeof row.name === 'string') : [];
    if (!providers.length) return [];
    const activeName = typeof state.memory?.active === 'string' ? state.memory.active : '';
    const activeRow = providers.find((row) => row.name === activeName) || null;
    const others = providers.filter((row) => row !== activeRow);
    const out = [];
    const main = activeRow
      ? h('div', { class: 'hs-mem-prov-card' }, providerPanel(activeRow, { active: true }))
      : h('div', { class: 'hs-k-group-list hs-mem-prov-builtin' }, kit.row({ id: 'builtin-only', leading: 'memory', title: t('providerBuiltinOnly'), subtitle: t('providerBuiltinOnlyText', { agent }) }).el);
    out.push(h('section', { class: 'hs-k-group hs-mem-prov-section' }, h('div', { class: 'hs-k-group-caption' }, h('span', { class: 'hs-k-group-title-text', text: t('providerTitle') })), main));
    if (others.length) {
      const rows = others.map((row) => otherRows[row.name] = kit.row({
        id: `provider-${row.name}`,
        leading: kit.monogram(label(row.name), { id: row.name, size: 24 }),
        title: label(row.name),
        subtitle: row.description || '',
        meta: statusBadge(row),
        accessory: 'chevron',
        onOpen: () => openInspector(row),
      }));
      out.push(kit.insetGroup({ title: t('providerOthersTitle'), rows }).el);
      // The declared label ("OAuth demo") is nicer than the plugin name: read it in the background (a Tier A GET).
      for (const row of others) {
        if (state.schemas.has(row.name) || row.status === 'missing') continue;
        cached(state.schemas, row.name, () => env.data.get(`provider:${row.name}`)).then((schema) => {
          if (!schema?.label) return;
          env.noteProviderLabel?.(row.name, schema.label);
          otherRows[row.name]?.update({ title: label(row.name), leading: kit.monogram(label(row.name), { id: row.name, size: 24 }) });
        }, () => { /* the inspector shows the error when opened */ });
      }
    }
    return out;
  }

  // ---- Curator -------------------------------------------------------------------------------------------------

  function createCuratorTask() {
    const tk = { status: 'idle', lines: [], sheet: null, controller: null, profile: null, polling: false, ended: null };
    const reopen = () => openSheet();
    function setChip() {
      if (tk.status === 'running') env.activity.set('curator', t('curatorChip'), reopen);
      else env.activity.clear('curator');
    }
    function openSheet() {
      if (tk.sheet) return;
      const agent = tk.profile || env.profile();
      tk.sheet = kit.activity({
        title: t('curatorActivity', { agent }),
        log: true,
        phases: tk.lines.length
          ? [{ afterMs: 0, text: t('curatorPhaseRun') }, { afterMs: 90_000, text: t('curatorPhaseLong') }]
          : [{ afterMs: 0, text: t('curatorPhaseStart') }, { afterMs: 1500, text: t('curatorPhaseRun') }, { afterMs: 90_000, text: t('curatorPhaseLong') }],
        onHide: () => { tk.sheet = null; setChip(); },
      });
      tk.sheet.result.then(() => { tk.sheet = null; });
      if (tk.lines.length) tk.sheet.replaceLines(tk.lines);
      if (tk.status !== 'running' && tk.ended) showEnd(tk.ended);
    }
    function showEnd(end) {
      const sheet = tk.sheet;
      if (!sheet) return;
      if (end.status === 'ok') sheet.done({ ok: true, title: t('curatorDone'), detail: t('curatorDoneDetail') });
      else if (end.status === 'failed') { sheet.replaceLines(tk.lines); sheet.done({ ok: false, title: t('curatorFailed'), detail: t('curatorFailedExit', { code: end.exitCode ?? '?' }) }); }
      else if (end.status === 'timeout') sheet.done({ ok: true, title: t('curatorTimeout'), detail: t('curatorTimeoutDetail') });
      else sheet.done({ ok: false, title: t('curatorGone'), detail: t('curatorGoneDetail') });
    }
    async function poll() {
      if (tk.polling || tk.status !== 'running') return;
      tk.polling = true;
      const controller = new AbortController();
      tk.controller = controller;
      let end;
      try {
        end = await ctx.api.pollAction('curator-run', {
          profile: tk.profile,
          lines: 200,
          intervalMs: 1200,
          maxPolls: 240,
          signal: controller.signal,
          onUpdate: (outcome) => {
            tk.lines = outcome.lines || [];
            tk.sheet?.replaceLines(tk.lines);
            if (state.action) state.action = { ...state.action, running: outcome.status === 'running' };
          },
        });
      } catch (error) {
        tk.polling = false;
        if (abortLike(error)) return; // paused (page hidden); resumes on show
        end = { status: 'gone', exitCode: null, lines: tk.lines };
      }
      tk.polling = false;
      tk.controller = null;
      tk.status = end.status === 'ok' ? 'ok' : 'ended';
      tk.ended = end;
      tk.lines = end.lines || tk.lines;
      setChip();
      if (tk.sheet) showEnd(end);
      else if (end.status === 'ok') ctx.toast({ kind: 'success', title: t('curatorDone'), detail: t('curatorDoneDetail') });
      else if (end.status === 'failed') ctx.toast({ kind: 'error', title: t('curatorFailed'), detail: t('curatorFailedExit', { code: end.exitCode ?? '?' }), action: { label: t('curatorShowLog'), onClick: openSheet } });
      else if (end.status === 'timeout') ctx.toast({ kind: 'info', title: t('curatorTimeout'), detail: t('curatorTimeoutDetail') });
      // The run may have archived skills: re-read the curator, the graph and the notes; tell the Graph tab.
      env.data.invalidate('curator', 'action', 'graph', 'memory');
      env.changed('skills', 'settings');
    }
    return {
      active: () => tk.status === 'running',
      lines: () => tk.lines,
      status: () => tk.status,
      async start() {
        const agent = env.profile();
        let res;
        try {
          res = await ctx.api.rest('/api/curator/run', { method: 'POST', profile: agent });
        } catch (error) {
          if (abortLike(error)) return;
          ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.fullMessage ?? error?.message ?? '' });
          return;
        }
        tk.profile = agent;
        tk.status = 'running';
        tk.lines = [];
        tk.ended = null;
        if (state.action) state.action = { ...state.action, running: true };
        openSheet();
        setChip();
        render();
        void poll();
        return res;
      },
      attach() {
        if (tk.status === 'running') return;
        tk.profile = env.profile();
        tk.status = 'running';
        tk.lines = Array.isArray(state.action?.lines) ? state.action.lines : [];
        tk.ended = null;
        setChip();
        void poll();
      },
      open: openSheet,
      pause() { tk.controller?.abort(); tk.controller = null; tk.polling = false; },
      resume() { if (tk.status === 'running') void poll(); },
      stop() { tk.controller?.abort(); tk.sheet?.close(); env.activity.clear('curator'); },
    };
  }

  async function confirmRun() {
    if (ctx.readOnly) return;
    if (task.active()) { task.open(); return; }
    const agent = env.profile();
    const cur = state.curator || {};
    const bullets = [
      t('curatorBulletStale', { count: Number(cur.stale_after_days) || 14 }),
      t('curatorBulletArchive', { count: Number(cur.archive_after_days) || 30 }),
    ];
    if (state.config?.curator?.consolidate === true) bullets.push(t('curatorBulletConsolidate'));
    bullets.push(t('curatorBulletTime'));
    const ok = await kit.confirm({ title: t('curatorConfirmTitle', { agent }), message: t('curatorConfirmMessage', { agent }), bullets, confirmLabel: t('curatorConfirm'), tone: 'primary' });
    if (!ok) return;
    await task.start();
  }

  async function setPaused(next) {
    const agent = env.profile();
    await ctx.api.rest('/api/curator/paused', { method: 'PUT', profile: agent, body: { paused: next } });
    if (state.curator) state.curator.paused = next;
    env.data.invalidate('curator');
    ctx.toast({ kind: 'success', title: next ? t('curatorPausedToast') : t('curatorResumedToast') });
    render();
  }

  function curatorGroup() {
    const agent = env.profile();
    const cur = state.curator;
    if (!cur) {
      const err = state.errors.curator;
      return kit.insetGroup({ title: t('curatorTitle'), rows: [h('div', { class: 'hs-mem-group-error' }, kit.errorState({ error: err || new Error(''), onRetry: () => { env.data.invalidate('curator'); void load({ quiet: true }); } }))] }).el;
    }
    const running = task.active() || state.action?.running === true;
    const s = curatorState(cur, running);
    const interval = fmt.duration((Number(cur.interval_hours) || 168) * 3600);
    const last = cur.last_run_at ? fmt.relTime(cur.last_run_at) : '';
    const title = s === 'running' ? t('curatorRunning') : s === 'paused' ? t('curatorPaused') : s === 'off' ? t('curatorOff') : t('curatorActive');
    const tone = s === 'running' ? 'accent' : s === 'paused' ? 'warn' : s === 'off' ? 'neutral' : 'ok';
    const summary = s === 'off' ? t('curatorOffText', { agent }) : (last ? t('curatorSummary', { interval, last }) : t('curatorSummaryNever', { interval }));
    const buttons = [];
    if (s === 'running') {
      buttons.push(kit.button({ label: t('curatorShowProgress'), kind: 'secondary', size: 'small', onClick: () => task.open() }));
    } else {
      if (s !== 'off') {
        const pause = kit.button({ label: cur.paused ? t('curatorResume') : t('curatorPause'), kind: 'secondary', size: 'small', icon: cur.paused ? 'play' : 'pause', onClick: async (event, handle) => {
          handle.setBusy(true);
          try { await setPaused(!cur.paused); } catch (error) {
            handle.setBusy(false);
            if (!abortLike(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.fullMessage ?? error?.message ?? '' });
          }
        } });
        kit.disableForReadOnly(pause);
        buttons.push(pause);
      }
      const run = kit.button({ label: t('curatorRunNow'), kind: 'secondary', size: 'small', disabled: s === 'off', disabledReason: t('curatorOffText', { agent }), onClick: () => { void confirmRun(); } });
      kit.disableForReadOnly(run);
      buttons.push(run);
    }
    const rows = [
      kit.row({ id: 'curator-state', leading: kit.statusDot({ tone: tone === 'accent' ? 'accent' : tone, pulse: s === 'running' }), title, subtitle: summary, accessory: h('span', { class: 'hs-mem-curator-buttons' }, ...buttons.map((b) => b.el)) }),
      kit.row({ id: 'curator-interval', kv: true, title: t('curatorInterval'), meta: interval }),
      kit.row({ id: 'curator-last', kv: true, title: t('curatorLastRun'), meta: cur.last_run_at ? `${fmt.dateTime(cur.last_run_at, { style: 'medium' })} · ${fmt.relTime(cur.last_run_at)}` : t('curatorNever') }),
      kit.row({ id: 'curator-stale', kv: true, title: t('curatorStale'), meta: t('curatorDaysUnused', { count: Number(cur.stale_after_days) || 0 }) }),
      kit.row({ id: 'curator-archive', kv: true, title: t('curatorArchive'), meta: t('curatorDaysUnused', { count: Number(cur.archive_after_days) || 0 }) }),
      kit.row({ id: 'curator-idle', kv: true, title: t('curatorIdle'), meta: t('curatorIdleHours', { count: Number(cur.min_idle_hours) || 0 }) }),
    ];
    return kit.insetGroup({ title: t('curatorTitle'), rows, footer: t('curatorFooter', { agent }) }).el;
  }

  function render() {
    if (!state.loaded) return;
    root.replaceChildren(layersGroup(), ...providerGroups(), curatorGroup());
    root.classList.toggle('is-dimmed', env.offline?.() === true);
  }

  return {
    async show({ params = {} } = {}) {
      state.visible = true;
      frame.setToolbar([]);
      frame.setPrimary(null);
      header();
      const force = state.stale || (state.loaded && Date.now() - state.at > 5 * 60 * 1000);
      state.stale = false;
      await load({ force, quiet: state.loaded && state.profile === env.profile() });
      if (params?.provider) {
        const row = (state.memory?.providers || []).find((item) => item.name === params.provider && item.name !== state.memory?.active);
        if (row) openInspector(row);
      }
      if (params?.curator === 'progress' && task.active()) task.open();
    },
    hide() { state.visible = false; },
    async refresh({ reason } = {}) { state.schemas = new Map(); state.oauth = new Map(); await load({ force: true, quiet: reason !== 'scope' && state.loaded }); },
    markStale() { state.stale = true; },
    onScope() { state.token += 1; state.profile = null; state.loaded = false; state.at = 0; },
    pause() { task.pause(); },
    resume() { task.resume(); },
    get ready() { return ready; },
    get at() { return state.at; },
    overflow() {
      const cur = state.curator;
      const s = curatorState(cur, task.active() || state.action?.running === true);
      const items = [{ id: 'refresh', title: t('menuRefresh') }];
      if (cur) {
        items.push({ separator: true });
        items.push({ id: 'curator-run', title: t('menuRunCurator'), enabled: !ctx.readOnly && (s === 'active' || s === 'paused') });
        if (s !== 'off') items.push({ id: 'curator-pause', title: cur.paused ? t('menuResumeCurator') : t('menuPauseCurator'), enabled: !ctx.readOnly && s !== 'running' });
      }
      return items;
    },
    onOverflow(id) {
      if (id === 'refresh') void this.refresh({ reason: 'manual' });
      else if (id === 'curator-run') void confirmRun();
      else if (id === 'curator-pause' && state.curator) {
        setPaused(!state.curator.paused).catch((error) => { if (!abortLike(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.fullMessage ?? error?.message ?? '' }); });
      }
    },
    rerender() { render(); },
    debugState() {
      const providers = Array.isArray(state.memory?.providers) ? state.memory.providers : [];
      return {
        tab: 'settings',
        profile: state.profile,
        loaded: state.loaded,
        counts: {
          providers: providers.length,
          active: state.memory?.active || '',
          statuses: Object.fromEntries(providers.map((row) => [row.name, row.status])),
          memoryEnabled: state.config?.memory?.memory_enabled !== false,
          userEnabled: state.config?.memory?.user_profile_enabled !== false,
          curator: curatorState(state.curator, task.active() || state.action?.running === true),
          curatorTask: task.status(),
          curatorLines: task.lines().length,
          oauth: Object.fromEntries([...state.oauth].map(([key, value]) => [key, oauthState(value?.value)])),
        },
        selected: null,
        errors: [state.error && `settings:${state.error.kind || 'error'}`, ...Object.entries(state.errors).filter(([, e]) => e && !abortLike(e)).map(([k, e]) => `${k}:${e.kind || 'error'}`)].filter(Boolean),
        readOnlySkipped: [],
      };
    },
    unmount() { state.token += 1; task.stop(); unregisterDirty(); state.drafts = new Map(); state.forms = new Map(); root.replaceChildren(); },
  };
}
