// Capiz: the chat-app sheet and the Telegram guided setup (DESIGN §6.2 "Messaging", connections.md §4).
//
// Save → PUT /api/messaging/platforms/{id}?profile= with only the changed `env` values and `clear_env`, never a
// redacted preview (Hermes refuses one with 400, and Capiz never shows or resends them; DESIGN §4.19). Hermes then
// starts, restarts or stops that agent's adapter at once (live.applied) or the change waits for a restart.
// Test → POST …/{id}/test (read semantics: recomputes the card, sends nothing to the platform).
// Telegram: start → QR code + "Open in Telegram" (qr.mjs, product decision) → poll status every 2 s with a countdown →
// collect numeric user ids (owner filled in) → Apply, which makes Hermes restart itself; so Apply sits behind the
// restart confirm (product decision) and a busy gateway answers restart_busy ("Chats are running…").
// WhatsApp linking and Team Gateway linking stay read-only (status only).
//
// Pure helpers (isSentinel, listValues, buildPlatformSave, saveOutcome, telegramIds) are node-tested.
// Stage 3 (D1 s3-adopt, DESIGN-3 §10.1): the chat-app sheet joins the unsaved-changes list while Save would send
// something ("Connections: The Telegram form for <agent> isn't saved."); the Telegram setup joins it once the bot is made
// but its people are not applied yet.

import { qrElement } from './qr.mjs';
import { pairingList } from './pairing.mjs';

export const LISTENER_MIRRORS = Object.freeze(['api_server', 'webhook']);
export const TELEGRAM_POLL_FIRST_MS = 1200;
export const TELEGRAM_POLL_MS = 2000;

// ---------------------------------------------------------------------------------------------------------------
// Pure

/** True for a redacted preview Hermes shows instead of a stored value (or its masked spellings). */
export function isSentinel(value, field = null) {
  const text = String(value ?? '').trim();
  if (!text) return false;
  if (text.startsWith('«redacted') || text === '***') return true;
  if (field?.redacted_value && text === String(field.redacted_value)) return true;
  return /^.{4}\.\.\..{4}$/.test(text);
}

/** A comma-separated allowlist value as clean entries. */
export function listValues(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  return String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
}

const sameList = (a, b) => a.length === b.length && a.every((item, i) => item === b[i]);

/**
 * The PUT body for a sheet's edits. edits = { enabled?: boolean, fields: { KEY: { value?, cleared?, list? } } }.
 * Only changed values go in `env` (trimmed, non-empty, never a sentinel); emptied or cleared fields that were set go
 * in `clear_env`; `enabled` only when it changed. Returns { body, changed, skippedSentinels }.
 */
export function buildPlatformSave(card, edits = {}) {
  const fields = new Map((Array.isArray(card?.env_vars) ? card.env_vars : []).map((field) => [field.key, field]));
  const env = {};
  const clear = [];
  const skippedSentinels = [];
  for (const [key, edit] of Object.entries(edits.fields || {})) {
    const field = fields.get(key);
    if (!field || !edit) continue;
    if (edit.list !== undefined) {
      const before = listValues(field.value);
      const after = [...new Set(listValues(edit.list))];
      if (sameList(before, after)) continue;
      if (!after.length) { if (field.is_set) clear.push(key); continue; }
      env[key] = after.join(',');
      continue;
    }
    if (edit.cleared) { if (field.is_set) clear.push(key); continue; }
    const value = String(edit.value ?? '').trim();
    if (!value) continue;
    if (isSentinel(value, field)) { skippedSentinels.push(key); continue; }
    env[key] = value;
  }
  const body = { env, clear_env: clear };
  if (typeof edits.enabled === 'boolean' && edits.enabled !== Boolean(card?.enabled)) body.enabled = edits.enabled;
  const changed = Object.keys(env).length > 0 || clear.length > 0 || 'enabled' in body;
  return { body, changed, skippedSentinels };
}

/** DESIGN-3 §10.1: the chat-app sheet holds unsaved work when Save would send something. Exported for the node tests. */
export function platformSheetDirty(card, edits) {
  try { return buildPlatformSave(card, edits).changed === true; } catch { return false; }
}

/** DESIGN-3 §10.1: the Telegram setup holds unsaved work between "the bot is ready" and Apply. For node tests. */
export function telegramSetupDirty(stage, applied) {
  return stage === 'ready' && applied !== true;
}

/**
 * What a save did (Desktop's reading: applied = live ? live.applied : hot_served):
 * { kind: off | not_configured | connecting | connected | applied | restart, detail }.
 */
export function saveOutcome(result) {
  const live = result?.live && typeof result.live === 'object' ? result.live : null;
  const applied = live ? Boolean(live.applied) : Boolean(result?.hot_served);
  const state = live?.state || null;
  const detail = String(live?.detail || '');
  if (state === 'disabled') return { kind: 'off', detail };
  if (state === 'not_configured') return { kind: 'not_configured', detail };
  if (applied && state === 'connecting') return { kind: 'connecting', detail };
  if (applied && state === 'connected') return { kind: 'connected', detail };
  if (applied) return { kind: 'applied', detail };
  return { kind: 'restart', detail };
}

/** Telegram allowlist entries: { ids, invalid } (ids must be digits; duplicates dropped). */
export function telegramIds(values) {
  const ids = [];
  const invalid = [];
  for (const raw of listValues(values)) {
    if (!/^\d+$/.test(raw)) invalid.push(raw);
    else if (!ids.includes(raw)) ids.push(raw);
  }
  return { ids, invalid };
}

/** Whether a card is the default agent's shared listener seen from another agent (read-only here). */
export function isMirrored(card, profile, launch = 'default') {
  return profile !== launch && LISTENER_MIRRORS.includes(card?.id) && Boolean(card?.ingress_url);
}

/** Prompts of required fields that are not set ("Bot token"). */
export function missingFields(card) {
  return (Array.isArray(card?.env_vars) ? card.env_vars : []).filter((field) => field.required && !field.is_set).map((field) => field.prompt || field.key);
}

function copyText(text) {
  try {
    if (globalThis.HSNative?.call) return globalThis.HSNative.call('clipboard.writeText', { text: String(text) });
    return navigator.clipboard.writeText(String(text));
  } catch { return Promise.resolve(); }
}

function openExternal(url) {
  try {
    const call = globalThis.HSNative?.call?.('shell.openExternal', { url });
    return call && typeof call.then === 'function' ? call.then((ok) => ok !== false, () => false) : Promise.resolve(Boolean(call));
  } catch { return Promise.resolve(false); }
}

/** A command line with a Copy button (WhatsApp linking, blocked catalog installs). */
export function commandBox(ctx, command) {
  const { kit, t } = ctx;
  const copy = kit.button({ label: t('copyCommand'), size: 'small', icon: 'copy', onClick: async () => {
    await copyText(command);
    copy.setLabel(t('commandCopied'));
    setTimeout(() => copy.setLabel(t('copyCommand')), 1400);
  } });
  return kit.h('div', { class: 'hs-conn-command' }, kit.h('code', { text: command }), copy.el);
}

// ---------------------------------------------------------------------------------------------------------------
// Chat-app sheet

/**
 * Open the sheet for one platform card. opts: { card, status ({key,tone,label}), onSaved(outcome, card),
 * onTelegram(), pairing: boolean }. Uses ctx.host.restart() for "Restart Hermes…" from a toast.
 */
export function openPlatformSheet(ctx, { card, status, onSaved = null, onTelegram = null } = {}) {
  const { kit, api, t } = ctx;
  const h = kit.h;
  const profile = ctx.scope.get();
  const launch = api.launch?.() || 'default';
  const mirrored = isMirrored(card, profile, launch);
  const readOnly = ctx.readOnly;
  const name = card.name || card.id;
  const controls = new Map(); // key → { kind, handle, field }
  let inlineError = null;

  const header = h('div', { class: 'hs-conn-psheet-head' },
    kit.monogram(name, { id: card.id, size: 40, glyph: 'message' }),
    h('div', { class: 'hs-conn-psheet-titles' },
      kit.statusDot({ tone: status.tone, pulse: status.pulse, label: status.label }),
      card.error_message ? h('p', { class: 'hs-conn-psheet-error', text: card.error_message }) : null,
      card.description ? h('p', { class: 'hs-conn-psheet-desc', text: card.description }) : null));

  const blocks = [header];
  if (mirrored) blocks.push(kit.infoCallout({ tone: 'neutral', icon: 'server', title: t('sheetMirroredTitle'), text: t('sheetMirroredText') }));
  if (card.id === 'telegram' && !mirrored) {
    const tg = kit.button({ label: t('sheetTelegramSetup'), icon: 'spark', onClick: () => { sheet.close(null); onTelegram?.(); } });
    if (readOnly) kit.disableForReadOnly(tg);
    blocks.push(h('div', { class: 'hs-conn-psheet-actions' }, tg.el));
  }
  if (card.id === 'whatsapp') {
    const command = profile === launch ? 'hermes whatsapp' : `hermes -p ${profile} whatsapp`;
    blocks.push(h('div', { class: 'hs-conn-callout-block' }, kit.infoCallout({ tone: 'neutral', icon: 'terminal', title: t('sheetWhatsappTitle'), text: t('sheetWhatsappText') }), commandBox(ctx, command)));
  }

  // Enable switch (staged; sent with Save)
  const enableToggle = kit.toggle({ checked: Boolean(card.enabled), label: t('sheetEnable', { agent: profile }) });
  if (readOnly) kit.disableForReadOnly(enableToggle);
  else if (mirrored) enableToggle.setDisabled(true, t('sheetMirroredText'));
  blocks.push(kit.insetGroup({ rows: [kit.row({ leading: 'person', title: t('sheetEnable', { agent: profile }), accessory: enableToggle })], footer: t('sheetEnableHelp', { agent: profile }) }).el);

  // Fields
  function fieldControl(field) {
    if (field.is_list) {
      const handle = kit.chipsInput({ values: listValues(field.value) });
      controls.set(field.key, { kind: 'list', handle, field });
      return kit.field({ label: field.prompt || field.key, help: field.description || t('sheetListHelp'), control: handle });
    }
    if (field.is_password) {
      const handle = kit.secretInput({ isSet: Boolean(field.is_set), placeholder: field.prompt || '' });
      controls.set(field.key, { kind: 'secret', handle, field });
      if (readOnly || mirrored) handle.setDisabled(true, readOnly ? kit.readOnlyReason() : t('sheetMirroredText'));
      return kit.field({ label: field.prompt || field.key, help: field.description, control: handle });
    }
    // Plain value: Hermes sends only a redacted preview when set, which Capiz never shows; typing replaces it.
    const input = kit.textInput({ placeholder: field.is_set ? t('sheetSavedPlaceholder') : '' });
    let cleared = false;
    const note = h('span', { class: 'hs-conn-field-note', hidden: true, text: t('sheetWillClear') });
    const clear = field.is_set ? kit.button({ label: t('sheetClear'), kind: 'plain', size: 'small', onClick: () => {
      cleared = !cleared;
      input.set('');
      input.setDisabled(cleared);
      note.hidden = !cleared;
      clear.setLabel(cleared ? t('sheetUndo') : t('sheetClear'));
    } }) : null;
    const wrap = h('div', { class: 'hs-conn-saved-field' }, input.el, clear?.el, note);
    if (readOnly || mirrored) { input.setDisabled(true); clear?.setDisabled(true, readOnly ? kit.readOnlyReason() : t('sheetMirroredText')); }
    controls.set(field.key, { kind: 'text', handle: { get value() { return input.value; }, get cleared() { return cleared; } }, field });
    return kit.field({ label: field.prompt || field.key, help: field.description, control: wrap });
  }
  const envVars = Array.isArray(card.env_vars) ? card.env_vars : [];
  const basic = envVars.filter((field) => !field.advanced);
  const advanced = envVars.filter((field) => field.advanced);
  if (basic.length) blocks.push(h('div', { class: 'hs-conn-form' }, h('div', { class: 'hs-conn-insp-caption' }, h('span', { text: t('sheetSetup') })), ...basic.map((field) => fieldControl(field).el)));
  if (advanced.length) {
    blocks.push(h('details', { class: 'hs-conn-more' }, h('summary', { text: t('sheetMore') }), h('div', { class: 'hs-conn-form' }, ...advanced.map((field) => fieldControl(field).el))));
  }

  // Home channel and test
  const kvRows = [];
  if (card.home_channel && (card.home_channel.name || card.home_channel.chat_id)) {
    kvRows.push(kit.row({ kv: true, title: t('sheetHome'), meta: [card.home_channel.name, card.home_channel.chat_id].filter(Boolean).join(' · ') }));
  }
  const testResult = h('div', { class: 'hs-conn-test-result', hidden: true });
  const testButton = kit.button({ label: t('sheetTest'), icon: 'bolt', size: 'small', onClick: async () => {
    testButton.setBusy(true);
    testResult.hidden = true;
    try {
      const result = await api.rest(`/api/messaging/platforms/${encodeURIComponent(card.id)}/test`, { method: 'POST', profile });
      const posture = { open: 'postureOpen', allowlist: 'postureAllowlist', pairing: 'posturePairing', deny_all: 'postureDenyAll' }[result?.auth_posture];
      testResult.replaceChildren(kit.statusDot({ tone: result?.ok ? 'ok' : 'warn', label: result?.ok ? t('sheetTestOk') : t('sheetTestNo') }),
        posture ? kit.badge({ text: t(posture), tone: result.auth_posture === 'open' || result.auth_posture === 'deny_all' ? 'warn' : 'neutral' }) : null,
        result?.message ? h('p', { text: String(result.message) }) : null);
    } catch (error) {
      testResult.replaceChildren(kit.statusDot({ tone: 'danger', label: kit.errorTitle(error) }), h('p', { text: error?.message || '' }));
    }
    testResult.hidden = false;
    testButton.setBusy(false);
  } });
  if (readOnly) kit.disableForReadOnly(testButton);
  kvRows.push(kit.row({ kv: true, title: t('sheetStatus'), meta: status.label, accessory: testButton }));
  blocks.push(kit.insetGroup({ rows: kvRows }).el, testResult);

  // Team Gateway (read-only, loaded only on request: it contacts Team Gateway; Tier B2 in the read-only test)
  if (card.relay_fronted || card.disabled_by_relay) {
    const relayBody = h('div', { class: 'hs-conn-relay' });
    const load = kit.button({ label: t('sheetRelayLoad'), size: 'small', icon: 'globe', onClick: async () => {
      load.setBusy(true);
      try {
        const data = await api.rest('/api/messaging/relay', { profile: launch });
        const mine = (Array.isArray(data?.platforms) ? data.platforms : []).find((row) => row.platform === card.id);
        const accounts = Array.isArray(mine?.accounts) ? mine.accounts : [];
        const where = data?.managed_by === 'portal' ? t('relayPortal') : t('relayConnector');
        relayBody.replaceChildren(
          h('p', { class: 'hs-conn-note', text: t('relayManaged', { where }) }),
          kit.insetGroup({ title: t('relayAccounts'), count: accounts.length, rows: accounts.length
            ? accounts.map((acct) => kit.row({ leading: 'person', title: String(acct.displayName || acct.platformUserId || ''), subtitle: String(acct.platformUserId || '') }))
            : [kit.row({ title: h('span', { class: 'hs-conn-none-inline', text: t('relayNone') }) })] }).el,
          h('p', { class: 'hs-conn-note', text: t('relayReadOnly') }),
          data?.portal_url && /^https:\/\//.test(data.portal_url) ? kit.button({ label: t('relayOpenPortal'), kind: 'plain', size: 'small', icon: 'external', onClick: () => openExternal(data.portal_url) }).el : null);
      } catch (error) {
        relayBody.replaceChildren(kit.errorState({ error }));
      }
      load.setBusy(false);
    } });
    if (ctx.readOnly && ctx.readOnlyTier !== 'B2') {
      relayBody.append(kit.readOnlyState({ tier: 'B2', host: '', what: 'outbound' }));
    } else {
      relayBody.append(h('div', { class: 'hs-conn-psheet-actions' }, load.el, h('span', { class: 'hs-conn-note', text: t('sheetRelayNote') })));
    }
    blocks.push(h('div', { class: 'hs-conn-callout-block' }, h('div', { class: 'hs-conn-insp-caption' }, h('span', { text: t('sheetRelayTitle') })), h('p', { class: 'hs-conn-note', text: t('sheetRelayText') }), relayBody));
  }

  // Who may message it (pairing for this platform), unless the read-only test (never loaded) or a built-in listener
  const hasAllowlist = envVars.some((field) => /_ALLOWED(_[A-Z]+)?$/.test(field.key));
  if (hasAllowlist) {
    if (ctx.readOnly) {
      blocks.push(h('p', { class: 'hs-conn-note', text: t('pairingReadOnly') }));
    } else {
      const list = pairingList(ctx, { platform: card.id, compact: true, names: () => new Map([[card.id, name]]) });
      blocks.push(list.el);
      void list.load();
    }
  }

  // Effect line
  const gatewayRunning = card.gateway_running !== false;
  const live = ['connected', 'retrying', 'connecting', 'fatal', 'startup_failed'].includes(card.state);
  if (!mirrored && !readOnly) {
    if (!gatewayRunning) blocks.push(kit.infoCallout({ tone: 'neutral', text: t('sheetEffectStopped') }));
    else if (live && card.enabled) blocks.push(kit.infoCallout({ tone: 'warn', text: t('sheetEffectLive', { name }) }));
  }
  const errorSlot = h('div', { class: 'hs-conn-sheet-error' });
  blocks.push(errorSlot);

  /** The sheet's edits as buildPlatformSave reads them (also the unsaved-changes check). */
  function collectEdits() {
    const edits = { enabled: enableToggle.checked, fields: {} };
    for (const [key, { kind, handle }] of controls) {
      if (kind === 'list') edits.fields[key] = { list: handle.values };
      else edits.fields[key] = { value: handle.value, cleared: Boolean(handle.cleared) };
    }
    return edits;
  }
  let savedOnce = false;
  const sheet = kit.sheet({
    title: name,
    subtitle: t('sheetSubtitle', { agent: profile }),
    size: 'large',
    body: h('div', { class: 'hs-conn-psheet' }, ...blocks),
    isDirty: () => !readOnly && !mirrored && !savedOnce && platformSheetDirty(card, collectEdits()),
    dirtyLabel: t('unsavedPlatform', { name: kit.cleanText(name, 24), agent: kit.cleanText(profile, 24) }),
    dirtyWhere: t('unsavedWhere'),
    actions: [{ id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' }, { id: 'save', label: ctx.common('save'), kind: 'primary', disabled: readOnly || mirrored }],
    onAction: async (id) => {
      if (id !== 'save') return true;
      return save();
    },
  });
  if (readOnly) sheet.setActionDisabled('save', true, kit.readOnlyReason());
  else if (mirrored) sheet.setActionDisabled('save', true, t('sheetMirroredText'));

  function showError(error) {
    inlineError = error;
    errorSlot.replaceChildren(kit.infoCallout({ tone: 'danger', title: kit.errorTitle(error), text: error?.message || '' }));
    errorSlot.scrollIntoView?.({ block: 'nearest' });
  }

  async function save() {
    const edits = collectEdits();
    const { body, changed } = buildPlatformSave(card, edits);
    if (!changed) { kit.toast({ kind: 'info', title: t('savedNothing') }); return true; }
    const restartsLive = gatewayRunning && live && card.enabled && body.enabled !== false;
    if (restartsLive) {
      const ok = await kit.confirm({ title: t('saveConfirmTitle', { name }), message: t('saveConfirmText'), confirmLabel: t('saveConfirmLabel'), tone: 'consequential' });
      if (!ok) return false;
    }
    let result;
    try {
      result = await api.rest(`/api/messaging/platforms/${encodeURIComponent(card.id)}`, { method: 'PUT', profile, body });
    } catch (error) {
      if (error?.name === 'AbortError') return false;
      showError(error);
      return false;
    }
    void inlineError;
    savedOnce = true;
    const outcome = saveOutcome(result);
    if (outcome.kind === 'connecting') kit.toast({ kind: 'success', title: t('savedLive', { name }) });
    else if (outcome.kind === 'off') kit.toast({ kind: 'success', title: t('savedOff', { name, agent: profile }) });
    else if (outcome.kind === 'not_configured') kit.toast({ kind: 'warning', title: t('savedNotConfigured', { name, fields: missingAfter(body) || outcome.detail.replace(/^needs\s+/i, '') }) });
    else if (outcome.kind === 'restart') kit.toast({ kind: 'warning', title: t('savedRestart', { name }), detail: t('savedRestartText'), action: { label: t('restartAction'), onClick: () => ctx.host?.restart?.() } });
    else kit.toast({ kind: 'success', title: t('savedApplied', { name }) });
    onSaved?.(outcome, card);
    return true;
  }

  function missingAfter(body) {
    const set = new Set([...Object.keys(body.env || {})]);
    const cleared = new Set(body.clear_env || []);
    return envVars.filter((field) => field.required && !set.has(field.key) && (!field.is_set || cleared.has(field.key))).map((field) => field.prompt || field.key).join(', ');
  }

  return sheet;
}

// ---------------------------------------------------------------------------------------------------------------
// Telegram guided setup

/**
 * The guided Telegram sheet. opts: { onDone() } (the page re-reads its cards). Apply runs behind ctx.host's restart
 * confirm; restarts are waited for with ctx.host.waitForReturn(bootId, onStage).
 */
export function openTelegramSetup(ctx, { onDone = null } = {}) {
  const { kit, api, t, fmt } = ctx;
  const h = kit.h;
  const profile = ctx.scope.get();
  let stage = 'intro'; // intro | starting | waiting | ready | applying | restarting | done | saved | expired | failed
  let pairing = null;  // the start answer
  let ready = null;    // the ready status
  let pollTimer = 0;
  let tickTimer = 0;
  let closed = false;
  let applied = false;
  let serviceDown = false;
  let lastError = null;
  let restartBusy = false;

  const nameInput = kit.textInput({ value: '', placeholder: 'Hermes Agent' });
  const nameField = kit.field({ label: t('tgBotName'), help: t('tgBotNameHelp'), control: nameInput });
  const users = kit.chipsInput({ values: [], validate: (value) => (/^\d+$/.test(value) ? true : t('tgUserInvalid')) });
  const usersField = kit.field({ label: t('tgUsers'), help: t('tgUsersHelp'), control: users });

  const sheet = kit.sheet({
    title: t('tgTitle'),
    subtitle: t('sheetSubtitle', { agent: profile }),
    size: 'medium',
    body: h('div'),
    isDirty: () => !ctx.readOnly && telegramSetupDirty(stage, applied),
    dirtyLabel: t('unsavedTelegram', { agent: kit.cleanText(profile, 24) }),
    dirtyWhere: t('unsavedWhere'),
    actions: [{ id: 'cancel', label: t('tgCancel'), kind: 'cancel' }, { id: 'go', label: t('tgStart'), kind: 'primary' }],
    onAction: async (id) => {
      if (id === 'cancel') return true;
      if (stage === 'intro' || stage === 'expired' || stage === 'failed') { await start(); return false; }
      if (stage === 'ready') { await apply(); return false; }
      if (stage === 'saved') { const restarted = await ctx.host?.restart?.({ busyHint: restartBusy }); if (restarted) { stage = 'done'; render(); } return false; }
      return true;
    },
  });
  if (ctx.readOnly) sheet.setActionDisabled('go', true, kit.readOnlyReason());

  function setGo(label, { disabled = false, hidden = false } = {}) {
    const button = sheet.button('go');
    if (!button) return;
    button.el.hidden = hidden;
    sheet.setActionLabel('go', label);
    sheet.setActionDisabled('go', disabled || ctx.readOnly, ctx.readOnly ? kit.readOnlyReason() : '');
  }

  function setCancel(label, hidden = false) {
    const button = sheet.button('cancel');
    if (!button) return;
    button.el.hidden = hidden;
    sheet.setActionLabel('cancel', label);
  }

  function countdown() {
    const end = fmt.toMs(pairing?.expires_at);
    const left = Number.isFinite(end) ? Math.max(0, Math.round((end - Date.now()) / 1000)) : null;
    return left === null ? '' : t('tgExpiresIn', { time: fmt.duration(left, { style: 'clock' }) });
  }

  function render() {
    if (closed) return;
    clearInterval(tickTimer);
    const nodes = [];
    if (stage === 'intro' || stage === 'starting') {
      nodes.push(h('p', { class: 'hs-conn-flow-phase', text: t('tgIntro') }), nameField.el);
      if (lastError) nodes.push(kit.infoCallout({ tone: 'danger', title: t('tgStartFailed'), text: lastError.message || '' }));
      setGo(t('tgStart'));
      setCancel(t('tgCancel'));
    } else if (stage === 'waiting') {
      const link = String(pairing?.deep_link || pairing?.qr_payload || '');
      const qrText = String(pairing?.qr_payload || link);
      const figure = qrText ? qrElement(qrText, { label: t('tgQrLabel'), pixels: 184 }) : null;
      const open = kit.button({ label: t('tgOpen'), kind: 'primary', icon: 'external', onClick: () => openExternal(link) });
      const copy = kit.button({ label: t('tgCopy'), icon: 'copy', onClick: async () => { await copyText(link); copy.setLabel(t('tgCopied')); setTimeout(() => copy.setLabel(t('tgCopy')), 1400); } });
      const timer = h('p', { class: 'hs-conn-note hs-conn-countdown', text: countdown() });
      tickTimer = setInterval(() => { timer.textContent = countdown(); }, 1000);
      nodes.push(
        h('div', { class: 'hs-conn-tg' },
          figure || kit.infoCallout({ tone: 'neutral', text: t('tgTooLong') }),
          h('div', { class: 'hs-conn-tg-side' },
            h('p', { class: 'hs-conn-flow-phase', text: t('tgIntro') }),
            h('div', { class: 'hs-conn-psheet-actions' }, open.el, copy.el),
            h('code', { class: 'hs-conn-link', text: link }),
            h('p', { class: 'hs-conn-waiting' }, kit.spinner({ size: 12 }), h('span', { text: t('tgWaiting') })),
            timer)),
      );
      if (serviceDown) nodes.push(kit.infoCallout({ tone: 'warn', text: t('tgServiceDown') }));
      setGo(t('tgApply'), { hidden: true });
      setCancel(t('tgCancel'));
    } else if (stage === 'ready' || stage === 'applying') {
      nodes.push(h('div', { class: 'hs-conn-flow-result is-ok' }, kit.icon('check', { size: 18 }),
        h('div', null, h('strong', { text: t('tgReady', { bot: ready?.bot_username || '' }) }), h('p', { text: t('tgReadyText') }))), usersField.el);
      if (lastError) nodes.push(kit.infoCallout({ tone: 'danger', title: kit.errorTitle(lastError), text: lastError.message || '' }));
      setGo(t('tgApply'));
      setCancel(t('tgCancel'));
    } else if (stage === 'restarting') {
      nodes.push(h('p', { class: 'hs-conn-waiting' }, kit.spinner({ size: 14 }), h('span', { text: t('tgRestarting') })));
      setGo(ctx.common('done'), { hidden: true });
      setCancel(ctx.common('hide'));
    } else if (stage === 'done') {
      nodes.push(h('div', { class: 'hs-conn-flow-result is-ok' }, kit.icon('check', { size: 18 }),
        h('div', null, h('strong', { text: t('tgDone') }), h('p', { text: t('tgDoneText', { bot: ready?.bot_username || '' }) }))));
      setGo(ctx.common('done'));
      setCancel('', true);
    } else if (stage === 'saved') {
      nodes.push(h('div', { class: 'hs-conn-flow-result is-warn' }, kit.icon('warning', { size: 18 }),
        h('div', null, h('strong', { text: t('tgBusyTitle') }), h('p', { text: restartBusy ? t('tgBusy') : t('tgSavedRestart') }))));
      setGo(t('restartAction'));
      setCancel(ctx.common('done'));
    } else if (stage === 'expired') {
      nodes.push(h('div', { class: 'hs-conn-flow-result is-warn' }, kit.icon('clock', { size: 18 }),
        h('div', null, h('strong', { text: t('tgExpired') }), h('p', { text: t('tgExpiredText') }))));
      setGo(t('tgStartAgain'));
      setCancel(t('tgCancel'));
    } else if (stage === 'slow') {
      nodes.push(kit.infoCallout({ tone: 'warn', text: t('tgSlow') }));
      setGo(ctx.common('done'));
      setCancel('', true);
    }
    sheet.setBody(h('div', { class: 'hs-conn-tgsheet', dataset: { stage } }, ...nodes));
  }

  async function start() {
    lastError = null;
    stage = 'starting';
    sheet.setBusy('go', true);
    try {
      const body = nameInput.value.trim() ? { bot_name: nameInput.value.trim() } : {};
      pairing = await api.rest('/api/messaging/telegram/onboarding/start', { method: 'POST', profile, body });
      stage = 'waiting';
      serviceDown = false;
      schedulePoll(TELEGRAM_POLL_FIRST_MS);
    } catch (error) {
      lastError = error;
      stage = 'intro';
    }
    sheet.setBusy('go', false);
    render();
  }

  function schedulePoll(ms = TELEGRAM_POLL_MS) {
    clearTimeout(pollTimer);
    if (closed) return;
    pollTimer = setTimeout(poll, ms);
  }

  async function poll() {
    if (closed || stage !== 'waiting' || !pairing) return;
    try {
      const status = await api.rest(`/api/messaging/telegram/onboarding/${encodeURIComponent(pairing.pairing_id)}`, { profile });
      if (status?.status === 'ready') {
        ready = status;
        const owner = String(status.owner_user_id || '');
        users.set(owner && /^\d+$/.test(owner) ? [owner] : []);
        stage = 'ready';
        render();
        return;
      }
      if (serviceDown) { serviceDown = false; render(); }
    } catch (error) {
      if (error?.status === 410 || error?.kind === 'not_found') { stage = 'expired'; pairing = null; render(); return; }
      if (!serviceDown) { serviceDown = true; render(); }
    }
    if (Number.isFinite(fmt.toMs(pairing?.expires_at)) && fmt.toMs(pairing.expires_at) < Date.now()) { stage = 'expired'; pairing = null; render(); return; }
    schedulePoll();
  }

  async function apply() {
    lastError = null;
    const { ids, invalid } = telegramIds(users.values);
    if (invalid.length) { usersField.setError(t('tgUserInvalid')); return; }
    if (!ids.length) { usersField.setError(t('tgUsersEmpty')); return; }
    usersField.setError(null);
    const confirm = await ctx.host?.confirmRestart?.({ title: t('tgApplyTitle'), message: t('tgApplyText'), confirmLabel: t('tgApplyConfirm') });
    if (!confirm?.ok) return;
    stage = 'applying';
    sheet.setBusy('go', true);
    let result;
    try {
      result = await api.rest(`/api/messaging/telegram/onboarding/${encodeURIComponent(pairing.pairing_id)}/apply`, { method: 'POST', profile, body: { allowed_user_ids: ids, profile }, timeoutMs: 30_000 });
    } catch (error) {
      sheet.setBusy('go', false);
      if (error?.status === 410 || error?.kind === 'not_found') { stage = 'expired'; pairing = null; render(); return; }
      lastError = error;
      stage = 'ready';
      render();
      return;
    }
    applied = true;
    sheet.setBusy('go', false);
    onDone?.();
    if (result?.restart_started) {
      stage = 'restarting';
      render();
      const back = await ctx.host?.waitForReturn?.(confirm.info?.bootId || '');
      if (closed) { if (back?.ok) kit.toast({ kind: 'success', title: t('tgDone'), detail: t('tgDoneText', { bot: result.bot_username || ready?.bot_username || '' }) }); onDone?.(); return; }
      stage = back?.ok ? 'done' : 'slow';
      onDone?.();
      render();
      return;
    }
    restartBusy = Boolean(result?.restart_busy);
    stage = 'saved';
    render();
  }

  sheet.result.then(() => {
    closed = true;
    clearTimeout(pollTimer);
    clearInterval(tickTimer);
    if (pairing && !applied) {
      void api.rest(`/api/messaging/telegram/onboarding/${encodeURIComponent(pairing.pairing_id)}`, { method: 'DELETE', profile }).catch(() => {});
    }
  });

  render();
  return sheet;
}
