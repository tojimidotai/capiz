// Capiz: the "Add an MCP server" sheet for Connections › MCP servers (P-mcp; DESIGN §6.2).
//
// → mcp.servers.add {name, config: {url, auth?} | {command, args, env?}, bearer_token?} (profile added by the API
// client), then, when "Start it now" is on, the caller runs Apply now (reload.mcp {confirm:true}). Errors land on the
// field they concern: 4090 exists / plugin-owned → Name; 4063 missing url/command → that field; 5024 "Bearer token is
// required" → API key; 4001 (Hermes refused a suspicious command) and anything else → the sheet's own error line.
//
// validateAddForm() and buildAddParams() are pure (node-tested); the sheet gets kit/api through ctx.
// Stage 3 (D1 s3-adopt, DESIGN-3 §10.1): the sheet joins the unsaved-changes list once anything differs from how it
// opened ("Connections: A new MCP server for <agent> isn't saved."); addFormDirty() is pure too.

import { NAME_RE, ENV_KEY_RE, splitArgs, cleanMessage } from './model.mjs';

/**
 * Check the form. form: { name, type: 'remote'|'local', url, signIn: 'none'|'key'|'oauth', apiKey, command,
 * argsText, env: [{key, value}] }. existing: names already used (config and plugin). Returns
 * { ok, errors: { name?, url?, apiKey?, command?, args?, env?: [{index, field: 'key'|'value', key, params}] } } where
 * each error is { key, params } naming a strings key.
 */
export function validateAddForm(form = {}, { existing = [] } = {}) {
  const errors = {};
  const name = String(form.name ?? '').trim();
  const taken = new Set([...(existing || [])].map((item) => String(item).toLowerCase()));
  if (!name) errors.name = { key: 'addNameRequired' };
  else if (!NAME_RE.test(name)) errors.name = { key: 'addNameInvalid' };
  else if (taken.has(name.toLowerCase())) errors.name = { key: 'addNameTaken', params: { name } };
  if (form.type === 'local') {
    const { command, error } = commandParts(form.command, form.argsText);
    if (!command) errors.command = { key: 'addCommandRequired' };
    if (error) errors[String(form.argsText ?? '').trim() ? 'args' : 'command'] = { key: 'addArgsUnclosed' };
    const envErrors = [];
    const seen = new Set();
    (Array.isArray(form.env) ? form.env : []).forEach((entry, index) => {
      const key = String(entry?.key ?? '').trim();
      const value = String(entry?.value ?? '');
      if (!key && !value) return;
      if (!ENV_KEY_RE.test(key)) envErrors.push({ index, field: 'key', key: 'addEnvKeyInvalid' });
      else if (seen.has(key)) envErrors.push({ index, field: 'key', key: 'addEnvKeyDuplicate', params: { key } });
      else if (!value) envErrors.push({ index, field: 'value', key: 'addEnvValueMissing', params: { key } });
      seen.add(key);
    });
    if (envErrors.length) errors.env = envErrors;
  } else {
    const url = String(form.url ?? '').trim();
    if (!url) errors.url = { key: 'addUrlRequired' };
    else if (!isWebUrl(url)) errors.url = { key: 'addUrlInvalid' };
    if (form.signIn === 'key' && !String(form.apiKey ?? '').trim()) errors.apiKey = { key: 'addKeyRequired' };
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

/** An http(s) URL with a host and no userinfo. */
export function isWebUrl(text) {
  try {
    const url = new URL(String(text));
    return (url.protocol === 'https:' || url.protocol === 'http:') && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** The command and its arguments: a whole command line pasted into Command (with Arguments empty) is split. */
export function commandParts(commandText, argsText) {
  const command = String(commandText ?? '').trim();
  const argsRaw = String(argsText ?? '').trim();
  if (!argsRaw && /\s/.test(command)) {
    const split = splitArgs(command);
    if (split.error) return { command, args: [], error: split.error };
    return { command: split.args[0] || '', args: split.args.slice(1), error: null };
  }
  const split = splitArgs(argsRaw);
  return { command, args: split.args, error: split.error };
}

/** The mcp.servers.add params for a valid form (validate first). Secrets go only where Hermes expects them. */
export function buildAddParams(form = {}) {
  const name = String(form.name ?? '').trim();
  if (form.type === 'local') {
    const { command, args } = commandParts(form.command, form.argsText);
    const config = { command, args };
    const env = {};
    for (const entry of Array.isArray(form.env) ? form.env : []) {
      const key = String(entry?.key ?? '').trim();
      if (key) env[key] = String(entry?.value ?? '');
    }
    if (Object.keys(env).length) config.env = env;
    return { name, config };
  }
  const config = { url: String(form.url ?? '').trim() };
  const params = { name, config };
  if (form.signIn === 'oauth') config.auth = 'oauth';
  else if (form.signIn === 'key') params.bearer_token = String(form.apiKey ?? '').trim();
  return params;
}

/** Which field a server refusal belongs to: 'name' | 'url' | 'command' | 'apiKey' | null (the sheet's error line). */
export function errorField(error, type = 'remote') {
  const code = Number(error?.code);
  const message = String(error?.message || '');
  if (code === 4090 || /already exists|provided by plugin/i.test(message)) return 'name';
  if (/bearer token/i.test(message)) return type === 'remote' ? 'apiKey' : null;
  if (code === 4063 && /name required/i.test(message)) return 'name';
  if (code === 4063) return type === 'local' ? 'command' : 'url';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The sheet

/** DESIGN-3 §10.1: anything typed or chosen that differs from the sheet's opening state. Exported for the node tests. */
export function addFormDirty(form = {}) {
  const typed = (value) => String(value ?? '').trim() !== '';
  if ([form.name, form.url, form.apiKey, form.command, form.argsText].some(typed)) return true;
  if ((Array.isArray(form.env) ? form.env : []).some((entry) => typed(entry?.key) || typed(entry?.value))) return true;
  return (form.type !== undefined && form.type !== 'remote') || (form.signIn !== undefined && form.signIn !== 'none') || form.startNow === false;
}

/**
 * Show the sheet. ctx: { kit, api, t, common }. opts: { agent, existing: names, onAdded({ name, startNow, signIn }) }.
 * Returns the kit sheet handle.
 */
export function openAddServer(ctx, { agent, existing = [], onAdded = null } = {}) {
  const { kit, api, t } = ctx;
  const { h } = kit;
  const form = { type: 'remote', signIn: 'none', startNow: true };

  const sheetError = h('div', { class: 'hs-mcp-sheet-error', hidden: true });
  const setSheetError = (title, text) => {
    sheetError.replaceChildren(...(title ? [kit.infoCallout({ tone: 'danger', title, text })] : []));
    sheetError.hidden = !title;
  };

  const nameInput = kit.textInput({ placeholder: t('addNamePlaceholder'), mono: true });
  nameInput.el.setAttribute('autocapitalize', 'off');
  const nameField = kit.field({ label: t('addName'), help: t('addNameHelp'), control: nameInput });

  const typeControl = kit.segmented({
    items: [{ id: 'remote', title: t('addTypeRemote') }, { id: 'local', title: t('addTypeLocal') }],
    value: 'remote',
    role: 'radiogroup',
    ariaLabel: t('addType'),
    onChange: (id) => { form.type = id; syncType(); },
  });
  const typeField = h('div', { class: 'hs-k-field hs-mcp-add-type' }, h('span', { class: 'hs-k-field-label', text: t('addType') }), typeControl.el);

  // Remote
  const urlInput = kit.textInput({ placeholder: t('addUrlPlaceholder'), mono: true, type: 'url' });
  const urlField = kit.field({ label: t('addUrl'), control: urlInput });
  const signInPopup = kit.popup({
    label: t('addSignIn'),
    items: [{ id: 'none', title: t('addSignInNone') }, { id: 'key', title: t('addSignInKey') }, { id: 'oauth', title: t('addSignInOAuth') }],
    value: 'none',
    ariaLabel: t('addSignIn'),
    onChange: (id) => { form.signIn = id; syncType(); },
  });
  const signInField = h('div', { class: 'hs-k-field hs-mcp-add-signin' }, h('span', { class: 'hs-k-field-label', text: t('addSignIn') }), signInPopup.el);
  const keyInput = kit.textInput({ type: 'password' });
  keyInput.el.classList.add('is-secret');
  keyInput.el.setAttribute('autocomplete', 'new-password');
  const keyField = kit.field({ label: t('addKey'), help: t('addKeyHelp', { agent }), control: keyInput });
  const remoteBox = h('div', { class: 'hs-mcp-add-group' }, urlField.el, signInField, keyField.el);

  // Local
  const commandInput = kit.textInput({ placeholder: t('addCommandPlaceholder'), mono: true });
  const commandField = kit.field({ label: t('addCommand'), help: t('addCommandHelp'), control: commandInput });
  const argsInput = kit.textInput({ placeholder: t('addArgsPlaceholder'), mono: true });
  const argsField = kit.field({ label: t('addArgs'), help: t('addArgsHelp'), control: argsInput });
  const envRows = [];
  const envList = h('div', { class: 'hs-mcp-env-list' });
  const envError = h('p', { class: 'hs-k-field-error', hidden: true, role: 'alert' });
  const addEnvButton = kit.button({ label: t('addEnvAdd'), kind: 'plain', size: 'small', icon: 'plus', onClick: () => { addEnvRow(); envRows[envRows.length - 1]?.key.focus(); } });
  const envBox = h('div', { class: 'hs-k-field hs-mcp-env' },
    h('span', { class: 'hs-k-field-label', text: t('addEnv') }), envList, h('div', { class: 'hs-mcp-env-foot' }, addEnvButton.el),
    h('p', { class: 'hs-k-field-help', text: t('addEnvHelp', { agent }) }), envError);
  const localWarning = kit.infoCallout({ tone: 'warn', text: t('addLocalWarning') });
  const localBox = h('div', { class: 'hs-mcp-add-group' }, commandField.el, argsField.el, envBox, localWarning);

  function addEnvRow(key = '', value = '') {
    const keyIn = kit.textInput({ value: key, placeholder: t('addEnvKey'), mono: true });
    keyIn.el.setAttribute('aria-label', t('addEnvKey'));
    keyIn.el.setAttribute('autocapitalize', 'characters');
    const valueIn = kit.textInput({ value, placeholder: t('addEnvValue'), type: 'password' });
    valueIn.el.classList.add('is-secret');
    valueIn.el.setAttribute('aria-label', t('addEnvValue'));
    valueIn.el.setAttribute('autocomplete', 'new-password');
    const entry = { key: keyIn, value: valueIn, el: null };
    const removeButton = kit.button({ icon: 'minus', kind: 'secondary', size: 'small', ariaLabel: t('addEnvRemove', { key: key || t('addEnvKey') }), title: t('addEnvRemove', { key: key || t('addEnvKey') }),
      onClick: () => { const i = envRows.indexOf(entry); if (i >= 0) envRows.splice(i, 1); entry.el.remove(); } });
    entry.el = h('div', { class: 'hs-mcp-env-row' }, keyIn.el, valueIn.el, removeButton.el);
    envRows.push(entry);
    envList.append(entry.el);
  }

  // Start now
  const startToggle = kit.toggle({ checked: true, label: t('addStartNow'), onChange: (next) => { form.startNow = next; } });
  const startRow = h('div', { class: 'hs-mcp-add-switch' },
    h('div', { class: 'hs-mcp-add-switch-text' }, h('strong', { text: t('addStartNow') }), h('p', { text: t('addStartNowHelp', { agent }) })),
    startToggle.el);

  function syncType() {
    const local = form.type === 'local';
    remoteBox.hidden = local;
    localBox.hidden = !local;
    keyField.el.hidden = local || form.signIn !== 'key';
  }

  function readForm() {
    return {
      ...form,
      name: nameInput.value,
      url: urlInput.value,
      apiKey: keyInput.value,
      command: commandInput.value,
      argsText: argsInput.value,
      env: envRows.map((entry) => ({ key: entry.key.value, value: entry.value.value })),
    };
  }

  function clearErrors() {
    for (const field of [nameField, urlField, keyField, commandField, argsField]) field.setError(null);
    for (const entry of envRows) { entry.key.el.removeAttribute('aria-invalid'); entry.value.el.removeAttribute('aria-invalid'); }
    envError.hidden = true;
    envError.replaceChildren();
    setSheetError('');
  }

  function showErrors(errors) {
    const fields = { name: nameField, url: urlField, apiKey: keyField, command: commandField, args: argsField };
    let first = null;
    for (const [id, field] of Object.entries(fields)) {
      const err = errors[id];
      if (!err) continue;
      field.setError(t(err.key, err.params || {}));
      first = first || field.el.querySelector('input, textarea');
    }
    if (errors.env?.length) {
      const err = errors.env[0];
      const entry = envRows[err.index];
      const input = entry ? (err.field === 'value' ? entry.value.el : entry.key.el) : null;
      for (const item of errors.env) {
        const row = envRows[item.index];
        (item.field === 'value' ? row?.value.el : row?.key.el)?.setAttribute('aria-invalid', 'true');
      }
      envError.replaceChildren(kit.icon('error', { size: 12 }), h('span', { text: t(err.key, err.params || {}) }));
      envError.hidden = false;
      first = first || input;
    }
    first?.focus?.();
  }

  async function submit() {
    clearErrors();
    const values = readForm();
    const check = validateAddForm(values, { existing });
    if (!check.ok) { showErrors(check.errors); return false; }
    const params = buildAddParams(values);
    try {
      await api.rpc('mcp.servers.add', params, { profile: agent });
    } catch (error) {
      if (error?.name === 'AbortError') return false;
      const message = cleanMessage(error);
      const field = errorField(error, values.type);
      const fields = { name: nameField, url: urlField, apiKey: keyField, command: commandField };
      if (field && fields[field] && !(field === 'apiKey' && values.signIn !== 'key')) {
        fields[field].setError(message);
        fields[field].el.querySelector('input')?.focus();
      } else {
        setSheetError(t('addRefusedTitle'), message || kit.errorTitle(error));
      }
      return false;
    }
    try { onAdded?.({ name: params.name, startNow: form.startNow, signIn: values.type === 'remote' ? values.signIn : 'none', type: values.type }); } catch (error) { console.warn('Capiz MCP: onAdded failed', error); }
    return true;
  }

  syncType();
  const body = h('div', { class: 'hs-mcp-add' }, sheetError, nameField.el, typeField, remoteBox, localBox, startRow);
  let added = false;
  const sheet = kit.sheet({
    title: t('addTitle'),
    subtitle: t('addSubtitle', { agent }),
    size: 'medium',
    body,
    isDirty: () => !added && api?.readOnly !== true && ctx.readOnly !== true && addFormDirty(readForm()),
    dirtyLabel: t('unsavedServer', { agent: kit.cleanText(agent, 24) }),
    dirtyWhere: t('unsavedWhere'),
    actions: [
      { id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' },
      { id: 'add', label: t('addSubmit'), kind: 'primary' },
    ],
    onAction: (id) => (id === 'add' ? submit().then((ok) => { if (ok) added = true; return ok; }) : undefined),
  });
  sheet.el.classList.add('hs-mcp-add-sheet');
  return sheet;
}
