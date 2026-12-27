// Capiz › Agents › Instructions (DESIGN §6.9): the agent's SOUL.md in a plain editor with a Preview, read
// with GET /api/profiles/{n}/soul and saved with PUT /api/profiles/{n}/soul {content} (the native layer mints the
// ticket for {n}, BUILD-PLAN F0b).
// Hermes 1.0.7 keeps no revision for SOUL.md (last writer wins), so before saving the page reads the file again and
// asks when someone else changed it since it was opened; a 409 (the mock's `agents soul-conflict`) asks the same.
// The draft survives tab switches; switching agent with unsaved changes asks first (detail.mjs). rev-ux-4: Revert asks
// before throwing the edits away, and an unsaved draft is kept in Capiz's page storage (ctx.store
// 'soul-draft.<agent>', with the text it started from), so quitting or closing the window doesn't lose it: the next
// time the tab opens the draft comes back with a note. Saving or reverting forgets it.
// fix2 (recheck-4): `state.base` is always the saved text as last read (what Revert puts back and what "Not saved"
// compares with); a restored draft keeps the text it started from separately (`state.draftBase`), only for Save's
// "someone else changed these instructions" check.
// Read-only test: the editor is read-only and Save is off.
// Stage 3 (T2 s3-card; DESIGN-3 §10.1): an unsaved draft is listed in the app-wide unsaved-changes registry
// (studio/dirty.mjs) while this editor exists, so ⌘Q and closing the window ask first; Review… brings it forward.
// Quit Without Saving keeps the stored draft as before.

import { isAbort } from '../../api.mjs';
import { dirty as dirtyRegistry } from '../../dirty.mjs';
import * as logic from './logic.mjs';

export function createInstructions(env) {
  const { ctx, t, data, name } = env;
  const { kit, fmt } = ctx;
  const h = kit.h;
  const state = { base: '', draftBase: null, exists: false, loaded: false, error: null, mode: 'edit', saving: false };

  const intro = h('p', { class: 'hs-ag-intro', text: t('soulIntro') });
  const modeSwitch = kit.segmented({
    items: [{ id: 'edit', title: t('soulEdit') }, { id: 'preview', title: t('soulPreview') }],
    value: 'edit', role: 'radiogroup', ariaLabel: t('soulModeLabel'),
    onChange: (id) => { state.mode = id; renderMode(); },
  });
  const area = h('textarea', {
    class: 'hs-k-input is-multiline hs-ag-soul',
    attrs: { spellcheck: 'true', 'aria-label': t('soulAria', { name }), rows: 18 },
    placeholder: t('soulPlaceholder'),
  });
  const preview = h('div', { class: 'hs-ag-soul-preview', hidden: true });
  const countEl = h('span', { class: 'hs-ag-soul-count' });
  const dirtyEl = h('span', { class: 'hs-ag-soul-dirty', hidden: true, text: t('soulUnsaved') });
  const revert = kit.button({ label: t('soulRevert'), kind: 'plain', onClick: () => { void confirmRevert(); } });
  const restoredNote = h('p', { class: 'hs-ag-soul-restored', hidden: true, attrs: { role: 'status' } });
  const draftKey = `soul-draft.${name}`;
  let draftTimer = 0;

  async function confirmRevert() {
    if (!isDirty()) return;
    const ok = await kit.confirm({
      title: t('discardTitle', { name }),
      message: t('discardMessage'),
      confirmLabel: t('discardConfirm'),
      cancelLabel: t('discardKeep'),
      tone: 'destructive',
    });
    if (!ok) return;
    area.value = state.base;
    state.draftBase = null;
    restoredNote.hidden = true;
    sync();
  }

  /** Keep (or forget) the unsaved draft in page storage, a moment after the last keystroke. */
  function saveDraftSoon() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => { void persistDraft(); }, 400);
  }
  async function persistDraft() {
    try {
      if (!ctx.readOnly && isDirty()) await ctx.store?.set?.(draftKey, { text: area.value, base: state.draftBase ?? state.base, at: Date.now() });
      else await ctx.store?.remove?.(draftKey);
    } catch { /* too large or storage unavailable: the draft stays in memory only */ }
  }
  const save = kit.button({ label: t('save'), kind: 'primary', onClick: () => { void doSave(); } });
  const bar = h('div', { class: 'hs-ag-soul-bar' }, countEl, dirtyEl, h('span', { class: 'hs-ag-spacer' }), revert.el, save.el);
  const editor = h('div', { class: 'hs-ag-soul-wrap' }, area, preview);
  const body = h('div', { class: 'hs-ag-soul-body' }, h('div', { class: 'hs-ag-soul-top' }, intro, modeSwitch.el), restoredNote, editor, bar);
  const el = h('div', { class: 'hs-ag-view hs-ag-instructions' }, kit.skeleton({ kind: 'mono', count: 8 }));

  area.addEventListener('input', () => sync());
  area.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!save.disabled) void doSave(); }
  });

  const isDirty = () => state.loaded && logic.soulChanged(area.value, state.base);
  let unregisterDirty = () => false;
  try {
    unregisterDirty = dirtyRegistry.register({
      id: `agents.soul.${name}`.slice(0, 64),
      label: t('instructionsDirtyLabel', { name }),
      where: t('dirtyWhere'),
      isDirty: () => !ctx.readOnly && isDirty(),
      focus: () => {
        void Promise.resolve(ctx.router?.go?.('agents', { tab: 'instructions', params: { select: name } }))
          .finally(() => setTimeout(() => { if (area.isConnected) area.focus({ preventScroll: false }); }, 120));
      },
    });
  } catch { /* the registry is full or unavailable: the stored draft still keeps the text */ }

  function sync() {
    const dirty = isDirty();
    if (state.loaded) saveDraftSoon();
    countEl.textContent = t('soulChars', { count: fmt.num(area.value.length) });
    dirtyEl.hidden = !dirty;
    if (ctx.readOnly) {
      kit.disableForReadOnly(save);
      kit.disableForReadOnly(revert);
    } else {
      save.set({ disabled: !dirty || state.saving, disabledReason: '' });
      revert.set({ disabled: !dirty || state.saving });
    }
    if (state.mode === 'preview') renderPreview();
    dirtyRegistry.touch();
  }

  function renderPreview() {
    const source = area.value.trim();
    preview.replaceChildren(source ? kit.markdown(area.value) : h('p', { class: 'hs-ag-muted', text: t('soulPreviewEmpty') }));
  }

  function renderMode() {
    const previewing = state.mode === 'preview';
    area.hidden = previewing;
    preview.hidden = !previewing;
    if (previewing) renderPreview();
    else area.focus({ preventScroll: true });
  }

  function render() {
    if (state.error && !state.loaded) {
      el.replaceChildren(kit.errorState({ error: state.error, onRetry: () => { void load({ force: true }); } }));
      return;
    }
    if (!state.loaded) return;
    if (el.firstChild !== body) el.replaceChildren(body);
    area.readOnly = Boolean(ctx.readOnly);
    area.classList.toggle('is-readonly', Boolean(ctx.readOnly));
    if (ctx.readOnly) area.title = kit.readOnlyReason();
    sync();
  }

  async function read({ force = true } = {}) {
    return logic.soulOf(await data.get(name, 'soul', { force }));
  }

  async function load({ force = false } = {}) {
    const row = env.rowOf(name);
    if (row && row.status === 'starting' && !row.served) {
      el.replaceChildren(kit.emptyState({ icon: 'agents', title: t('startingTitle', { name }), message: t('startingMessage') }));
      return;
    }
    if (state.loaded && !force) { render(); return; }
    if (state.loaded && isDirty()) { render(); return; } // never replace a draft under the user's hands
    try {
      const soul = await read({ force });
      state.base = soul.content;
      state.draftBase = null;
      state.exists = soul.exists;
      state.loaded = true;
      state.error = null;
      area.value = soul.content;
      await restoreDraft(soul.content);
    } catch (error) {
      if (isAbort(error)) return;
      state.error = error;
    }
    render();
  }

  /** A draft kept from an earlier visit (or launch) comes back; when the saved text changed since, Save asks first. */
  async function restoreDraft(current) {
    if (ctx.readOnly) return;
    let draft = null;
    try { draft = await ctx.store?.get?.(draftKey, null); } catch { draft = null; }
    if (!draft || typeof draft.text !== 'string' || !logic.soulChanged(draft.text, current)) return;
    area.value = draft.text;
    // Save compares against the text the draft started from, so a change made elsewhere since then gets the
    // "Someone else changed these instructions" question instead of being overwritten silently. The saved text just
    // read stays the revert target (state.base): Revert puts back what is saved now, not the draft's old base.
    state.draftBase = typeof draft.base === 'string' ? draft.base : null;
    restoredNote.textContent = t('soulDraftRestored');
    restoredNote.hidden = false;
  }

  async function conflictChoice() {
    const sheet = kit.sheet({
      title: t('soulConflictTitle'),
      body: [h('p', { class: 'hs-k-confirm-message', text: t('soulConflictMessage', { name }) })],
      size: 'small',
      role: 'alertdialog',
      actions: [
        { id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' },
        { id: 'reload', label: t('soulConflictReload'), kind: 'secondary' },
        { id: 'overwrite', label: t('soulConflictOverwrite'), kind: 'primary', isDefault: true },
      ],
    });
    return sheet.result;
  }

  async function reloadTheirs() {
    try {
      const soul = await read({ force: true });
      state.base = soul.content;
      state.draftBase = null;
      state.exists = soul.exists;
      area.value = soul.content;
      restoredNote.hidden = true;
      sync();
      ctx.toast({ kind: 'info', title: t('soulReloaded') });
    } catch (error) {
      if (!isAbort(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
    }
  }

  async function put(content) {
    await ctx.api.rest(`/api/profiles/${encodeURIComponent(name)}/soul`, { method: 'PUT', body: { content } });
  }

  async function doSave() {
    if (ctx.readOnly || state.saving || !isDirty()) return;
    state.saving = true;
    save.setBusy(true);
    sync();
    const content = area.value;
    try {
      // 1.0.7 writes last-writer-wins: look first, so an outside edit since this editor opened is not lost silently.
      let current = null;
      let accepted = null; // the outside text the user chose to overwrite
      try { current = await read({ force: true }); } catch (error) { if (isAbort(error)) return; }
      const openedWith = state.draftBase ?? state.base; // the text this edit started from
      if (current && logic.soulChanged(current.content, openedWith) && logic.soulChanged(current.content, content)) {
        const choice = await conflictChoice();
        if (choice === 'reload') { await reloadTheirs(); return; }
        if (choice !== 'overwrite') return;
        accepted = current.content;
      }
      try {
        await put(content);
      } catch (error) {
        if (error?.kind !== 'conflict') throw error;
        // A 409 for the change the user already chose to overwrite is retried once; a newer change asks again.
        let latest = null;
        try { latest = await read({ force: true }); } catch (readError) { if (isAbort(readError)) return; }
        if (accepted === null || !latest || logic.soulChanged(latest.content, accepted)) {
          const choice = await conflictChoice();
          if (choice === 'reload') { await reloadTheirs(); return; }
          if (choice !== 'overwrite') return;
        }
        await put(content);
      }
      state.base = content;
      state.draftBase = null;
      state.exists = true;
      restoredNote.hidden = true;
      data.invalidate(name, 'soul', 'describe');
      ctx.toast({ kind: 'success', title: t('soulSaved', { name }), detail: t('appliesNewChats') });
    } catch (error) {
      if (!isAbort(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
    } finally {
      state.saving = false;
      save.setBusy(false);
      sync();
    }
  }

  return {
    el,
    load,
    dirty: isDirty,
    show() { if (state.loaded) sync(); },
    debug() {
      return { loaded: state.loaded, length: area.value.length, exists: state.exists, dirty: isDirty(), mode: state.mode, readOnly: area.readOnly, error: state.error?.kind || null };
    },
    /** The view goes (agent switch, page unmount): leave the unsaved-changes registry. */
    dispose() { unregisterDirty(); },
    /** The person chose to discard the edits (agent switch): forget the kept draft as well. */
    discard() {
      clearTimeout(draftTimer);
      area.value = state.base;
      state.draftBase = null;
      void ctx.store?.remove?.(draftKey)?.catch?.(() => {});
    },
    /** Harness/test hook: put text in the editor as if typed. */
    setDraft(text) { area.value = String(text ?? ''); sync(); },
    save: () => doSave(),
  };
}
