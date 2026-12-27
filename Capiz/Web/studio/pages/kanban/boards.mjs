// Capiz › Kanban: board sheets (DESIGN §6.8 board menu). New board → POST /api/plugins/kanban/boards
// {slug, name, description} (plugin_api.py 1526-1541, idempotent on slug); Rename → PATCH /boards/{slug} {name,
// description} (1544-1566). Archive is a confirm in index.mjs (DELETE /boards/{slug}?delete=false). Capiz remembers
// which board is open itself and never calls /boards/{slug}/switch (Hermes' CLI pointer stays as it is).

import { SLUG_RE, slugFromName } from './model.mjs';

/**
 * openBoardSheet({ ctx, t, mode: 'new' | 'rename', board: { slug, name, description }, save(body) })
 * → Promise<answer | null>
 */
export function openBoardSheet({ ctx, t, mode = 'new', board = null, save }) {
  const { kit } = ctx;
  const h = kit.h;
  const renaming = mode === 'rename';
  const state = { name: renaming ? String(board?.name || '') : '', slug: renaming ? String(board?.slug || '') : '', description: renaming ? String(board?.description || '') : '', slugTouched: false };
  const nameInput = kit.textInput({ value: state.name, placeholder: t('fieldBoardNamePlaceholder'), onInput: (value) => {
    state.name = value;
    nameField.setError(null);
    if (!renaming && !state.slugTouched) { state.slug = slugFromName(value); slugInput.set(state.slug); slugField.setError(null); }
  } });
  nameInput.el.setAttribute('maxlength', '120');
  const nameField = kit.field({ label: t('fieldBoardName'), control: nameInput });
  const slugInput = kit.textInput({ value: state.slug, mono: true, placeholder: 'garden-project', onInput: (value) => { state.slug = value.trim(); state.slugTouched = true; slugField.setError(null); } });
  slugInput.el.setAttribute('maxlength', '64');
  const slugField = kit.field({ label: t('fieldBoardSlug'), help: t('fieldBoardSlugHelp'), control: slugInput });
  const descInput = kit.textInput({ value: state.description, multiline: true, rows: 3, placeholder: t('fieldBoardDescriptionPlaceholder'), onInput: (value) => { state.description = value; } });
  const descField = kit.field({ label: t('fieldBoardDescription'), control: descInput });
  const fields = renaming ? [nameField.el, descField.el] : [nameField.el, slugField.el, descField.el];
  let answer = null;
  const sheet = kit.sheet({
    title: renaming ? t('renameBoardTitle', { name: board?.name || board?.slug || '' }) : t('newBoardTitle'),
    body: h('div', { class: 'hs-kb-form' }, ...fields),
    size: 'small',
    actions: [
      { id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' },
      { id: 'save', label: renaming ? t('saveBoard') : t('createBoard'), kind: 'primary', isDefault: true },
    ],
    onAction: async (id) => {
      if (id !== 'save') return true;
      const name = state.name.trim();
      if (!name) { nameField.setError(t('fieldBoardNameRequired')); nameInput.focus(); return false; }
      const body = { name, description: state.description.trim() };
      if (!renaming) {
        const slug = state.slug.trim();
        if (!SLUG_RE.test(slug)) { slugField.setError(t('fieldBoardSlugInvalid')); slugInput.focus(); return false; }
        body.slug = slug;
      }
      try {
        answer = await save(body);
        return true;
      } catch (error) {
        (renaming ? nameField : slugField).setError(String(error?.message || kit.errorTitle(error)));
        return false;
      }
    },
  });
  if (ctx.readOnly) sheet.setActionDisabled('save', true, kit.readOnlyReason());
  return sheet.result.then((value) => (value === 'save' ? answer : null));
}
