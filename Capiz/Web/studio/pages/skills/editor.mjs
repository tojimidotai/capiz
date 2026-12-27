// Capiz › Skills › editor sheet (DESIGN §6.3 "Edit"): the SKILL.md source of an agent-made or external skill,
// prefilled from GET /api/learning/node?id=<name>, with a rendered preview, saved with PUT /api/learning/node
// {id, content}. Hermes validates (frontmatter, description width, size); its refusal is shown under the field and the
// sheet stays open. A light local pre-check catches an empty text or a broken header block first.
// Stage 3 (D1 s3-adopt, DESIGN-3 §10.1): the sheet joins the unsaved-changes list while the text differs from what
// Hermes sent ("Skills: SKILL.md of <skill> isn't saved.").

const CHECK_KEYS = {
  empty: 'checkEmpty',
  no_frontmatter: 'checkNoFrontmatter',
  unclosed: 'checkUnclosed',
  no_name: 'checkNoName',
  no_description: 'checkNoDescription',
  no_body: 'checkNoBody',
};

/** DESIGN-3 §10.1: unsaved once the SKILL.md text differs from Hermes' copy (nothing before it arrived). For node tests. */
export function skillEditorDirty(original, value) {
  return original !== null && original !== undefined && String(value ?? '') !== String(original);
}

export async function openSkillEditor(env, row, { onSaved } = {}) {
  const { ctx, kit, t, c, model } = env;
  const h = kit.h;
  const profile = env.profile();
  const name = row.name;
  let original = null;
  let mode = 'edit';

  const input = kit.textInput({ multiline: true, mono: true, rows: 22, value: '' });
  input.el.classList.add('hs-skills-editor-text');
  input.el.setAttribute('aria-label', t('editorTitle', { name }));
  input.setDisabled(true);
  const field = kit.field({ label: '', help: t('editorHelp'), control: input });
  const preview = h('div', { class: 'hs-skills-editor-preview', hidden: true });
  const loading = kit.skeleton({ kind: 'mono', count: 12 });
  const seg = kit.segmented({
    items: [{ id: 'edit', title: t('editorEdit') }, { id: 'preview', title: t('editorPreview') }],
    value: 'edit', role: 'tablist', ariaLabel: t('editorTitle', { name }),
    onChange: (id) => { mode = id; sync(); },
  });
  const body = h('div', { class: 'hs-skills-editor' }, seg.el, loading, field.el, preview);
  field.el.hidden = true;

  const dirty = () => skillEditorDirty(original, input.value);
  function sync() {
    const loaded = original !== null;
    loading.hidden = loaded;
    field.el.hidden = !loaded || mode !== 'edit';
    preview.hidden = !loaded || mode !== 'preview';
    if (loaded && mode === 'preview') preview.replaceChildren(kit.markdown(model.stripFrontmatter(input.value)));
    sheet.setActionDisabled('save', !loaded || !dirty());
  }

  const sheet = kit.sheet({
    title: t('editorTitle', { name }),
    subtitle: t('editorSubtitle'),
    size: 'large',
    body,
    isDirty: () => !ctx.readOnly && dirty(),
    dirtyLabel: t('unsavedSkill', { name: kit.cleanText(name, 24) }),
    dirtyWhere: t('unsavedWhere'),
    actions: [
      { id: 'cancel', label: c('cancel'), kind: 'cancel' },
      { id: 'save', label: t('editorSave'), kind: 'primary', disabled: true },
    ],
    onAction: async (id) => {
      if (id === 'cancel') {
        if (!dirty()) return true;
        const discard = await kit.confirm({ title: t('editorDiscardTitle'), message: t('editorDiscardMessage', { name }), confirmLabel: t('editorDiscard'), tone: 'destructive' });
        return discard;
      }
      if (id !== 'save') return true;
      const problem = model.checkSkillText(input.value);
      if (problem) {
        field.setError(t(CHECK_KEYS[problem] || 'checkEmpty'));
        if (mode !== 'edit') { mode = 'edit'; seg.set('edit'); sync(); }
        return false;
      }
      field.setError(null);
      try {
        await ctx.api.rest('/api/learning/node', { method: 'PUT', profile, body: { id: name, content: input.value } });
      } catch (error) {
        if (env.isAbort(error)) return false;
        field.setError(error?.message || kit.errorTitle(error));
        if (mode !== 'edit') { mode = 'edit'; seg.set('edit'); sync(); }
        return false;
      }
      original = input.value;
      ctx.toast({ kind: 'success', title: t('editorSaved', { name }), detail: t('editorSavedDetail') });
      try { onSaved?.(); } catch { /* the page refreshes on its own too */ }
      return true;
    },
  });
  input.el.addEventListener('input', () => { field.setError(null); sync(); });

  async function load() {
    try {
      const res = await ctx.api.rest('/api/learning/node', { profile, query: { id: name } });
      original = String(res?.content ?? '');
      input.set(original);
      input.setDisabled(false);
      sync();
      setTimeout(() => { try { input.el.focus(); input.el.setSelectionRange(0, 0); input.el.scrollTop = 0; } catch { /* ignore */ } }, 30);
    } catch (error) {
      if (env.isAbort(error)) return;
      sheet.setBody(kit.errorState({ error, onRetry: () => { sheet.setBody(body); void load(); } }));
    }
  }
  sync();
  await load();
  return sheet;
}
