// Capiz › Memory › Graph: node writes (DESIGN §6.6 "Edit/Delete/Archive as Notes/Skills").
//   Skill  Edit…     GET /api/learning/node?id=<name> (SKILL.md) → editor sheet → PUT /api/learning/node {id, content}
//          Archive…  confirm (restorable) → DELETE /api/learning/node {id}   (Hermes archives a skill on delete)
//   Memory Edit… / Delete…  go through the Memory page's own editor and confirm (ctx.host.editMemory / deleteMemory)
//          so they behave exactly like Notes; the fallbacks below are used only when that host is missing (the
//          _host dev page): a counter against the file's limit, the budget pre-check, Hermes' refusals inline.
// Every call names the agent (?profile=). Nothing here runs in the read-only test (the buttons are disabled there,
// and each function returns false at once as a second guard).
// Stage 3 (D1 s3-adopt, DESIGN-3 §10.1): both editor sheets join the unsaved-changes list while their text differs
// from what Hermes sent ("Memory: SKILL.md of <skill> isn't saved.").

import { budgetEstimate, isStaleMessage, parseMemoryId, DEFAULT_LIMITS } from './model.mjs';
import { isAbort } from '../../../api.mjs';

const messageOf = (error) => String(error?.fullMessage ?? error?.message ?? '');

/**
 * DESIGN-3 §10.1: an editor holds unsaved work once its text differs from Hermes' copy (`trim`: compared as it would be
 * saved, for memory entries). Nothing is dirty before Hermes' copy arrived. Exported for the node tests.
 */
export function textEditorDirty(original, value, { trim = false } = {}) {
  if (original === null || original === undefined) return false;
  const a = String(value ?? '');
  const b = String(original);
  return trim ? a.trim() !== b.trim() : a !== b;
}

/** Skill editor sheet. Resolves true when Hermes saved the new SKILL.md. */
export async function editSkill(env, node) {
  const { ctx, kit, t, c } = env;
  if (ctx.readOnly || !node) return false;
  const h = kit.h;
  const profile = env.profile();
  let original = null;
  let saved = false;

  const input = kit.textInput({ multiline: true, rows: 18, mono: true, value: '' });
  input.el.classList.add('hs-mg-editor-text');
  input.setDisabled(true);
  const fieldHandle = kit.field({ label: t('skillEditLabel'), help: t('skillEditHelp'), control: input });
  const loading = kit.skeleton({ kind: 'mono', count: 9 });
  const form = h('div', { class: 'hs-mg-editor' }, loading, fieldHandle.el);
  fieldHandle.el.hidden = true;

  const sync = () => {
    const loaded = original !== null;
    loading.hidden = loaded;
    fieldHandle.el.hidden = !loaded;
    sheet.setActionDisabled('save', !loaded || input.value === original || !input.value.trim());
  };

  const sheet = kit.sheet({
    title: t('skillEditTitle', { name: node.label }),
    subtitle: t('skillEditSubtitle', { agent: profile }),
    size: 'large',
    body: form,
    isDirty: () => !ctx.readOnly && !saved && textEditorDirty(original, input.value),
    dirtyLabel: t('unsavedSkill', { name: kit.cleanText(node.label || node.id, 24) }),
    dirtyWhere: t('unsavedWhere'),
    actions: [
      { id: 'cancel', label: c('cancel'), kind: 'cancel' },
      { id: 'save', label: t('skillEditSave'), kind: 'primary', disabled: true },
    ],
    onAction: async (id) => {
      if (id === 'cancel') {
        if (original === null || input.value === original) return true;
        return kit.confirm({ title: t('discardTitle'), message: t('discardMessage'), confirmLabel: t('discard'), tone: 'destructive' });
      }
      if (id !== 'save') return true;
      fieldHandle.setError(null);
      try {
        await ctx.api.rest('/api/learning/node', { method: 'PUT', profile, body: { id: node.id, content: input.value } });
      } catch (error) {
        if (isAbort(error)) return false;
        fieldHandle.setError(messageOf(error) || kit.errorTitle(error));
        return false;
      }
      saved = true;
      ctx.toast({ kind: 'success', title: t('skillSaved'), detail: t('skillSavedDetail') });
      return true;
    },
  });
  input.el.addEventListener('input', () => { fieldHandle.setError(null); sync(); });
  sync();
  try {
    const res = await ctx.api.rest('/api/learning/node', { profile, query: { id: node.id } });
    original = String(res?.content ?? '');
    input.set(original);
    input.setDisabled(false);
    sync();
    setTimeout(() => { try { input.el.focus(); input.el.setSelectionRange(0, 0); input.el.scrollTop = 0; } catch { /* ignore */ } }, 30);
  } catch (error) {
    if (!isAbort(error)) {
      loading.hidden = true;
      sheet.setBody(kit.errorState({ error: Object.assign(error, { message: messageOf(error) }), onRetry: () => { sheet.close(null); void editSkill(env, node).then((ok) => { if (ok) env.afterWrite?.('skills', node.id); }); } }));
    }
  }
  await sheet.result;
  return saved;
}

/** Archive a skill after a confirm. Resolves true when Hermes archived it. */
export async function archiveSkill(env, node) {
  const { ctx, kit, t } = env;
  if (ctx.readOnly || !node || node.pinned) return false;
  const profile = env.profile();
  const ok = await kit.confirm({
    title: t('archiveTitle', { name: node.label }),
    message: t('archiveMessage'),
    bullets: [t('archiveRestore', { name: node.id })],
    confirmLabel: t('archiveConfirm'),
    tone: 'destructive',
  });
  if (!ok) return false;
  try {
    await ctx.api.rest('/api/learning/node', { method: 'DELETE', profile, body: { id: node.id } });
  } catch (error) {
    if (!isAbort(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: messageOf(error) });
    return false;
  }
  ctx.toast({ kind: 'success', title: t('archived', { name: node.label }), detail: t('archivedDetail', { name: node.id }) });
  return true;
}

/** Memory editor used without the Memory page host (the _host dev page). Resolves true when Hermes saved it. */
export async function editMemoryFallback(env, node) {
  const { ctx, kit, t, c, fmt } = env;
  if (ctx.readOnly || !node) return false;
  const h = kit.h;
  const profile = env.profile();
  const parsed = parseMemoryId(node.id);
  const source = parsed?.source === 'profile' ? 'profile' : 'memory';
  const limits = env.limits?.() || null;
  const limit = (source === 'profile' ? limits?.user : limits?.memory) || DEFAULT_LIMITS[source];
  let original = null;
  let saved = false;

  const input = kit.textInput({ multiline: true, rows: 8, value: '' });
  input.el.classList.add('hs-mg-editor-text', 'is-memory');
  input.setDisabled(true);
  const fieldHandle = kit.field({ label: t('memoryEditLabel'), control: input });
  const counterFill = h('span', { class: 'hs-mg-meter-fill' });
  const counterText = h('span', { class: 'hs-mg-meter-text' });
  const counter = h('div', { class: 'hs-mg-meter', attrs: { 'aria-live': 'polite' } }, h('span', { class: 'hs-mg-meter-bar', attrs: { 'aria-hidden': 'true' } }, counterFill), counterText);
  const notice = h('p', { class: 'hs-mg-editor-notice', hidden: true, role: 'status' });
  const loading = kit.skeleton({ kind: 'mono', count: 5 });
  const form = h('div', { class: 'hs-mg-editor' }, loading, fieldHandle.el, counter, notice);
  fieldHandle.el.hidden = true;
  counter.hidden = true;

  const sync = () => {
    const loaded = original !== null;
    loading.hidden = loaded;
    fieldHandle.el.hidden = !loaded;
    counter.hidden = !loaded;
    if (!loaded) { sheet.setActionDisabled('save', true); return; }
    const check = budgetEstimate(env.model(), node.id, input.value, limit);
    const ratio = limit > 0 ? check.total / limit : 0;
    counter.className = `hs-mg-meter is-${check.over > 0 ? 'danger' : ratio >= 0.9 ? 'warn' : 'ok'}`;
    counterFill.style.setProperty('--hs-mg-fill', String(Math.min(1, ratio)));
    counterText.textContent = (check.exact ? t('memoryEditCounter', { used: fmt.num(check.total), limit: fmt.num(limit) }) : t('memoryEditCounterApprox', { used: fmt.num(check.total), limit: fmt.num(limit) }));
    const message = check.empty ? t('memoryEditEmpty') : (check.over > 0 ? t('memoryEditOver', { count: check.over }) : '');
    notice.textContent = message;
    notice.hidden = !message;
    sheet.setActionDisabled('save', !check.ok || input.value.trim() === original.trim());
  };

  const sheet = kit.sheet({
    title: t('memoryEditTitle'),
    subtitle: source === 'profile' ? t('memoryEditSubtitleProfile', { agent: profile }) : t('memoryEditSubtitleMemory', { agent: profile }),
    size: 'medium',
    body: form,
    isDirty: () => !ctx.readOnly && !saved && textEditorDirty(original, input.value, { trim: true }),
    dirtyLabel: t('unsavedMemory', { agent: kit.cleanText(profile, 24) }),
    dirtyWhere: t('unsavedWhere'),
    actions: [
      { id: 'cancel', label: c('cancel'), kind: 'cancel' },
      { id: 'save', label: t('memoryEditSave'), kind: 'primary', disabled: true },
    ],
    onAction: async (id) => {
      if (id === 'cancel') {
        if (original === null || input.value.trim() === original.trim()) return true;
        return kit.confirm({ title: t('discardTitle'), message: t('discardMessage'), confirmLabel: t('discard'), tone: 'destructive' });
      }
      if (id !== 'save') return true;
      fieldHandle.setError(null);
      try {
        await ctx.api.rest('/api/learning/node', { method: 'PUT', profile, body: { id: node.id, content: input.value.trim() } });
      } catch (error) {
        if (isAbort(error)) return false;
        const message = messageOf(error);
        fieldHandle.setError(isStaleMessage(message) ? t('memoryStale') : (message || kit.errorTitle(error)));
        return false;
      }
      saved = true;
      ctx.toast({ kind: 'success', title: t('memorySaved') });
      return true;
    },
  });
  input.el.addEventListener('input', () => { fieldHandle.setError(null); sync(); });
  sync();
  try {
    const res = await ctx.api.rest('/api/learning/node', { profile, query: { id: node.id } });
    original = String(res?.content ?? '');
    input.set(original);
    input.setDisabled(false);
    sync();
    setTimeout(() => { try { input.el.focus(); } catch { /* ignore */ } }, 30);
  } catch (error) {
    if (!isAbort(error)) {
      loading.hidden = true;
      const message = messageOf(error);
      if (isStaleMessage(message)) sheet.setBody(kit.infoCallout({ tone: 'warn', text: t('memoryStale'), action: { label: t('refreshMap'), kind: 'secondary', onClick: () => { sheet.close(null); env.reload?.(); } } }));
      else sheet.setBody(kit.errorState({ error: Object.assign(error, { message }) }));
    }
  }
  await sheet.result;
  return saved;
}

/** Memory delete used without the Memory page host. Resolves true when Hermes removed the entry. */
export async function deleteMemoryFallback(env, node) {
  const { ctx, kit, t } = env;
  if (ctx.readOnly || !node) return false;
  const profile = env.profile();
  const ok = await kit.confirm({
    title: t('memoryDeleteTitle'),
    message: t('memoryDeleteMessage', { title: node.label, file: node.source === 'profile' ? t('fileProfile') : t('fileMemory') }),
    confirmLabel: t('memoryDeleteConfirm'),
    tone: 'destructive',
  });
  if (!ok) return false;
  try {
    await ctx.api.rest('/api/learning/node', { method: 'DELETE', profile, body: { id: node.id } });
  } catch (error) {
    if (isAbort(error)) return false;
    const message = messageOf(error);
    if (isStaleMessage(message)) ctx.toast({ kind: 'warning', title: t('memoryDeleteStale'), detail: t('memoryDeleteStaleDetail') });
    else ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: message });
    return false;
  }
  ctx.toast({ kind: 'success', title: t('memoryDeleted') });
  return true;
}
