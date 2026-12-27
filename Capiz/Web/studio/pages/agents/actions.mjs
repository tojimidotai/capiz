// Capiz › Agents: per-agent actions shared by the detail header, the roster's right-click menu and the
// Advanced tab (routines-agents §3.4; all writes are mock-only in testing and off in the read-only test).
//   Chat with <agent>   ctx.app.newChat({profile}) (returns to chat; nothing is sent)
//   Edit description…   PUT /api/profiles/{n}/description {description}
//   Rename…             PATCH /api/profiles/{n}?profile={n} {new_name} (registry ticket for {n}; never default), then
//                       identify is refreshed and the agent is selected under its new name
//   Delete…             typed confirm; DELETE /api/profiles/{n}?profile={n}; never default, never the agent new chats
//                       use; `settlement_pending` is reported; identify refreshed
//   Export…             POST /api/profiles/{n}/export/download → application/gzip → the native save panel
//                       (dialog.saveFile; the bytes stay in Capiz until the user picks a place)
//   Copy setup command  clipboard.writeText through the native bridge
// Stage 3 (T2 s3-card; DESIGN-3 §6.10), with the agent card on:
//   Open direct chat    window.__hsApp.openDirectChat(name) (chat-core, C1) after the route moves to the chat; without
//                       that hook, the agent's existing direct chat (Bot Chat) opens like any chat; none → off
//   Customise…          the agent card (window.__hsTeam.openAgentCard); replaces Edit description… and focuses Description

import { isAbort } from '../../api.mjs';
import * as logic from './logic.mjs';

const SAVE_MAX = 16 * 1024 * 1024;
// rev-live-2: 1.0.7 waits up to 60 s for a multiplexed gateway to release the agent, then renames (or deletes, with a
// 10 s stop poll and the folder removal) inside the request.
const RENAME_TIMEOUT_MS = 90_000;
const DELETE_TIMEOUT_MS = 120_000;

function base64FromBytes(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function createActions(env) {
  const { ctx, t } = env;
  const { kit } = ctx;
  const h = kit.h;
  const enc = (value) => encodeURIComponent(value);

  function deleteBlocked(row) {
    if (!row) return '';
    if (row.isDefault) return t('deleteDefaultBlocked');
    if (row.name === ctx.api.active()) return t('deleteActiveBlocked');
    return '';
  }

  function chatWith(row) {
    if (!row) return;
    void ctx.app.newChat({ profile: row.name });
  }

  const cardMode = () => env.flags?.agentCard === true && env.cardOn?.() === true;

  /** Whether the agent's direct chat can open now (and why not). Opening one for the first time writes in Hermes. */
  function directState(row) {
    if (!row || row.status === 'starting') return { enabled: false, reason: t('chatStartingReason') };
    const hook = typeof globalThis.__hsApp?.openDirectChat === 'function';
    if (!hook && !row.botChat) return { enabled: false, reason: '' };
    if (ctx.readOnly && !row.botChat) return { enabled: false, reason: kit.readOnlyReason() };
    return { enabled: true, reason: '' };
  }

  async function openDirect(row) {
    if (!directState(row).enabled) return false;
    const hook = globalThis.__hsApp?.openDirectChat;
    if (typeof hook === 'function') {
      await ctx.router.go('chat');
      return hook(row.name);
    }
    return ctx.app.openSession(row.botChat.id, { profile: row.name });
  }

  function customise(row, { focus = '' } = {}) {
    if (!row) return null;
    if (!cardMode()) return focus === 'description' ? editDescription(row) : null;
    return env.openCard(focus ? { name: row.name, focus } : row.name);
  }

  /** The split button's menu (detail header): Open direct chat · Customise…. */
  function cardMenuItems(row) {
    const direct = directState(row);
    return [
      { id: 'direct', title: t('openDirectChat'), enabled: direct.enabled, disabledReason: direct.reason, onSelect: () => openDirect(row) },
      { id: 'customise', title: t('customiseEllipsis'), enabled: cardMode(), onSelect: () => customise(row) },
    ];
  }

  async function copyText(text, button) {
    try {
      if (globalThis.HSNative?.call) await globalThis.HSNative.call('clipboard.writeText', { text });
      else await globalThis.navigator?.clipboard?.writeText?.(text);
      button?.setLabel?.(ctx.common('copied'));
      setTimeout(() => button?.setLabel?.(ctx.common('copy')), 1400);
    } catch {
      ctx.toast({ kind: 'error', title: t('copyFailed') });
    }
  }

  async function editDescription(row) {
    if (!row || ctx.readOnly) return;
    const input = kit.textInput({ value: row.description || '', multiline: true, rows: 3, placeholder: t('descriptionPlaceholder') });
    const field = kit.field({ label: t('fieldDescription'), help: t('descriptionHelp'), control: input });
    const sheet = kit.sheet({
      title: t('descriptionTitle', { name: row.name }),
      body: [h('div', { class: 'hs-ag-form' }, field.el)],
      size: 'small',
      actions: [{ id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' }, { id: 'save', label: ctx.common('save'), kind: 'primary' }],
      onAction: async (id) => {
        if (id !== 'save') return true;
        const description = input.value.trim();
        if (description.length > 500) { field.setError(t('descriptionTooLong')); return false; }
        try {
          await ctx.api.rest(`/api/profiles/${enc(row.name)}/description`, { method: 'PUT', body: { description } });
        } catch (error) {
          if (isAbort(error)) return false;
          field.setError(error?.fullMessage ?? error?.message ?? kit.errorTitle(error));
          return false;
        }
        ctx.toast({ kind: 'success', title: t('descriptionSaved', { name: row.name }) });
        env.data.invalidate(row.name, 'describe');
        await env.refreshRoster();
        return true;
      },
    });
    return sheet.result;
  }

  /** Re-identify until `check(names)` holds (a new agent is served, a removed one is gone), up to ~30 s. */
  async function waitForServed(check, { attempts = 20, delayMs = 1500 } = {}) {
    for (let i = 0; i < attempts; i += 1) {
      try { await env.rediscover(); } catch { /* keep trying */ }
      if (check(ctx.api.profiles())) return true;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    return false;
  }

  /**
   * After Hermes renamed `from` to `to`: page scopes follow (api.noteProfileRenamed), and so does the chat: its agent
   * when it used this one, and (fix2, recheck-1) every chat filed under the old name, so the open chat continues in
   * the same stored chat instead of starting a new one. The chat hook only changes what names `from`.
   */
  function finishRename(from, to) {
    try { ctx.api.noteProfileRenamed?.(from, to); } catch { /* optional */ }
    try { void ctx.app.renameActiveProfile?.(from, to); } catch { /* optional hook */ }
    if (ctx.api.scope?.get?.() === from) ctx.api.scope.set(to);
  }

  async function rename(row) {
    if (!row || ctx.readOnly || row.isDefault) return;
    const existing = env.rows().map((item) => item.name);
    const input = kit.textInput({ value: row.name, placeholder: t('namePlaceholder') });
    input.el.classList.add('hs-ag-name-input');
    input.el.setAttribute('autocapitalize', 'off');
    input.el.setAttribute('spellcheck', 'false');
    const field = kit.field({ label: t('fieldNewName'), help: t('nameHelp'), control: input });
    const bullets = [t('renameBulletChats', { name: row.name }), t('renameBulletMoves')];
    if (row.name === ctx.api.active()) bullets.push(t('renameBulletActive'));
    const list = h('ul', { class: 'hs-k-confirm-bullets' }, ...bullets.map((text) => h('li', { text })));
    let sheet;
    const check = () => {
      const verdict = logic.validateName(input.value, { existing, current: row.name });
      const message = verdict.ok || verdict.code === 'same' ? '' : nameError(t, verdict);
      field.setError(message || null);
      sheet?.setActionDisabled('rename', !verdict.ok);
      return verdict;
    };
    input.el.addEventListener('input', check);
    sheet = kit.sheet({
      title: t('renameTitle', { name: row.name }),
      body: [h('div', { class: 'hs-ag-form' }, field.el, list)],
      size: 'small',
      actions: [{ id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' }, { id: 'rename', label: t('renameConfirm'), kind: 'primary', disabled: true }],
      onAction: async (id) => {
        if (id !== 'rename') return true;
        const verdict = check();
        if (!verdict.ok) return false;
        const newName = input.value.trim();
        sheet.setTitle(t('renameWorking', { name: row.name }));
        try {
          // rev-live-2: under a multiplexed gateway 1.0.7 renames inside the request and first waits (up to 60 s,
          // profiles_remove.py OWNER_RELEASE_WAIT_SECONDS) for the gateway to let go of the agent, so allow 90 s.
          await ctx.api.rest(`/api/profiles/${enc(row.name)}`, { method: 'PATCH', profile: row.name, body: { new_name: newName }, timeoutMs: RENAME_TIMEOUT_MS });
        } catch (error) {
          if (isAbort(error)) { sheet.setTitle(t('renameTitle', { name: row.name })); return false; }
          // A timeout does not mean Hermes stopped: look again before calling it a failure.
          if (error?.kind === 'timeout') {
            const done = await waitForServed((names) => names.includes(newName) || !names.includes(row.name), { attempts: 3, delayMs: 1500 });
            const rows = await env.refreshRoster({ select: newName }).then(() => env.rows(), () => env.rows());
            if (done && rows.some((item) => item.name === newName)) {
              finishRename(row.name, newName);
              ctx.toast({ kind: 'success', title: t('renamed', { old: row.name, name: newName }) });
              return true;
            }
            sheet.setTitle(t('renameTitle', { name: row.name }));
            field.setError(t('renameSlow'));
            return false;
          }
          sheet.setTitle(t('renameTitle', { name: row.name }));
          field.setError(error?.fullMessage ?? error?.message ?? kit.errorTitle(error));
          return false;
        }
        // rev-web-1/2: the chat (when it used this agent) and every page scope follow the new name before the roster
        // is read again, so nothing falls back to 'default'.
        finishRename(row.name, newName);
        sheet.setTitle(t('renameWaiting', { name: newName }));
        const served = await waitForServed((names) => names.includes(newName) && !names.includes(row.name), { attempts: 12, delayMs: 1000 });
        env.data.forget(row.name);
        await env.refreshRoster({ select: newName });
        void ctx.app.refreshAgents?.(); // the chat's Bot Mode deck follows the rename
        ctx.toast({ kind: served ? 'success' : 'warning', title: t('renamed', { old: row.name, name: newName }), detail: served ? '' : t('renamedNotServed') });
        return true;
      },
    });
    setTimeout(() => { try { input.el.select(); } catch { /* ignore */ } }, 40);
    return sheet.result;
  }

  async function remove(row) {
    if (!row || ctx.readOnly) return;
    const blocked = deleteBlocked(row);
    if (blocked) { ctx.toast({ kind: 'info', title: t('deleteNotPossible'), detail: blocked }); return; }
    const ok = await kit.confirm({
      title: t('deleteTitle', { name: row.name }),
      message: t('deleteMessage'),
      bullets: [t('deleteBulletFolder'), t('deleteBulletChats'), ctx.common('cantBeUndone')],
      confirmLabel: t('deleteConfirm'),
      requireText: row.name,
    });
    if (!ok) return;
    env.setBusy?.(row.name, true);
    let answer = null;
    try {
      answer = await ctx.api.rest(`/api/profiles/${enc(row.name)}`, { method: 'DELETE', profile: row.name, timeoutMs: DELETE_TIMEOUT_MS });
    } catch (error) {
      env.setBusy?.(row.name, false);
      if (isAbort(error)) return;
      if (error?.kind === 'not_found') {
        ctx.toast({ kind: 'info', title: t('deleteAlreadyGone', { name: row.name }) });
      } else if (error?.kind === 'timeout' && await waitForServed((names) => !names.includes(row.name), { attempts: 3, delayMs: 1500 })
        && !(await env.refreshRoster().then(() => env.rows(), () => env.rows())).some((item) => item.name === row.name)) {
        // rev-live-2: the request outlived the timeout but Hermes finished the delete: report what happened.
        answer = { ok: true };
      } else {
        ctx.toast({ kind: 'error', title: t('deleteFailed', { name: row.name }), detail: error?.fullMessage ?? error?.message ?? '' });
        await env.refreshRoster();
        return;
      }
    }
    // fix2 (recheck-3): a rename that led to this agent no longer keeps scopes on its name while Hermes stops serving it.
    try { ctx.api.noteProfileRemoved?.(row.name); } catch { /* optional */ }
    await waitForServed((names) => !names.includes(row.name), { attempts: 8, delayMs: 1000 });
    env.setBusy?.(row.name, false);
    env.data.forget(row.name);
    await env.refreshRoster({ select: ctx.api.active() || 'default', confirmDirty: false });
    void ctx.app.refreshAgents?.(); // the chat's Bot Mode deck drops the deleted agent
    if (answer?.settlement_pending) {
      ctx.toast({ kind: 'warning', title: t('deletedPending', { name: row.name }), detail: answer.retry_command ? t('deletedPendingDetail', { command: String(answer.retry_command) }) : t('deletedPendingNoCommand') });
    } else {
      ctx.toast({ kind: 'success', title: t('deleted', { name: row.name }) });
    }
  }

  async function exportAgent(row, button) {
    if (!row || ctx.readOnly) return;
    button?.setBusy?.(true);
    try {
      const response = await ctx.api.rest(`/api/profiles/${enc(row.name)}/export/download`, { method: 'POST', body: {}, raw: true, timeoutMs: 120_000 });
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > SAVE_MAX) { ctx.toast({ kind: 'error', title: t('exportTooLarge') }); return; }
      if (!globalThis.HSNative?.call) { ctx.toast({ kind: 'error', title: t('exportNoSave') }); return; }
      const saved = await globalThis.HSNative.call('dialog.saveFile', { suggestedName: `${row.name}.tar.gz`, base64: base64FromBytes(bytes) });
      if (saved) ctx.toast({ kind: 'success', title: t('exported', { name: row.name }), detail: t('exportedDetail') });
    } catch (error) {
      if (!isAbort(error)) ctx.toast({ kind: 'error', title: t('exportFailed', { name: row.name }), detail: error?.fullMessage ?? error?.message ?? '' });
    } finally {
      button?.setBusy?.(false);
    }
  }

  function menuItems(row) {
    const ro = Boolean(ctx.readOnly);
    const blocked = deleteBlocked(row);
    const card = cardMode();
    const direct = directState(row);
    return [
      { id: 'chat', title: t('chatWith', { name: row.name }), enabled: row.status !== 'starting', onSelect: () => chatWith(row) },
      ...(card ? [{ id: 'direct', title: t('openDirectChat'), enabled: direct.enabled, disabledReason: direct.reason, onSelect: () => openDirect(row) }] : []),
      { separator: true },
      card
        ? { id: 'customise', title: t('customiseEllipsis'), onSelect: () => customise(row, { focus: 'description' }) }
        : { id: 'describe', title: t('editDescriptionEllipsis'), enabled: !ro, onSelect: () => editDescription(row) },
      { id: 'rename', title: t('renameEllipsis'), enabled: !ro && !row.isDefault, onSelect: () => rename(row) },
      { id: 'export', title: t('exportEllipsis'), enabled: !ro, onSelect: () => exportAgent(row) },
      { id: 'setup', title: t('copySetupCommand'), onSelect: async () => {
        let command = logic.setupCommand(null, row.name);
        try { command = logic.setupCommand(await env.data.get(row.name, 'setup'), row.name); } catch { /* fallback */ }
        await copyText(command, null);
        ctx.toast({ kind: 'success', title: t('copiedSetup'), detail: command });
      } },
      { separator: true },
      { id: 'delete', title: t('deleteEllipsis'), enabled: !ro && !blocked, onSelect: () => remove(row) },
    ];
  }

  return { chatWith, copyText, editDescription, rename, remove, exportAgent, menuItems, deleteBlocked, waitForServed, openDirect, customise, cardMenuItems, directState };
}

/** The inline message for a failed name check. */
export function nameError(t, verdict) {
  switch (verdict.code) {
    case 'empty': return t('nameEmpty');
    case 'too_long': return t('nameTooLong');
    case 'uppercase': return t('nameUppercase', { name: verdict.suggestion });
    case 'pattern': return t('namePattern');
    case 'reserved': return t('nameReserved');
    case 'exists': return t('nameExists');
    case 'same': return t('nameSame');
    default: return '';
  }
}
