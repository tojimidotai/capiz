// Capiz › Kanban: the New card sheet (DESIGN §6.8). POST /api/plugins/kanban/tasks?board=<slug>
// {title, body?, assignee?, priority, triage} (CreateTaskBody, plugin_api.py 459-507). Starts in Triage by default, where
// Hermes looks at the card first (and may split it); Ready + an agent means that agent picks it up within a minute.
// The answer may carry `warning` (a ready card with an agent while no dispatcher runs); the page shows it.
// Stage 3 (D1 s3-adopt, DESIGN-3 §10.1): the sheet joins the unsaved-changes list while the card differs from how the
// sheet opened ("Kanban: A new card isn't saved.").

import { PRIORITIES } from './model.mjs';

/** The card as it would be created, as one comparable string. Exported for the node tests. */
export function newCardSnapshot({ title = '', body = '', agent = '', priority = 0, start = 'triage' } = {}) {
  return JSON.stringify([String(title || '').trim(), String(body || '').trim(), String(agent || ''), Number(priority) || 0, start === 'ready' ? 'ready' : 'triage']);
}

/** DESIGN-3 §10.1: unsaved while the card differs from how the sheet opened. For node tests. */
export function newCardDirty(state, initial) {
  return typeof initial === 'string' && newCardSnapshot(state) !== initial;
}

/**
 * openNewCard({ ctx, t, boardName, served, roster, defaults: { agent, start }, create(body) → Promise<answer> })
 * → { result: Promise<answer | null>, sheet }
 */
export function openNewCard({ ctx, t, boardName, served = [], roster = [], defaults = {}, create }) {
  const { kit } = ctx;
  const h = kit.h;
  const state = {
    title: String(defaults.title || ''),
    body: '',
    agent: String(defaults.agent || ''),
    priority: 0,
    start: defaults.start === 'ready' ? 'ready' : 'triage',
  };
  const initial = newCardSnapshot(state);
  const touch = () => { try { sheet.touchDirty(); } catch { /* before the sheet exists */ } };
  const titleInput = kit.textInput({ value: state.title, placeholder: t('fieldTitlePlaceholder'), onInput: (value) => { state.title = value; titleField.setError(null); } });
  titleInput.el.setAttribute('maxlength', '300');
  const titleField = kit.field({ label: t('fieldTitle'), control: titleInput });
  const bodyInput = kit.textInput({ multiline: true, rows: 4, placeholder: t('fieldDescriptionPlaceholder'), onInput: (value) => { state.body = value; } });
  const bodyField = kit.field({ label: t('fieldDescription'), control: bodyInput });
  const names = [...new Set([...served, ...roster])];
  const agentItems = [{ id: '', title: t('unassigned') }, { separator: true }, ...names.map((name) => ({ id: name, title: name }))];
  const agentPopup = kit.popup({ label: t('fieldAgent'), items: agentItems, value: state.agent, onChange: (value) => { state.agent = value; syncHelp(); touch(); } });
  const priorityPopup = kit.popup({ label: t('fieldPriority'), items: PRIORITIES.map((p) => ({ id: String(p.value), title: t(p.key) })), value: '0', onChange: (value) => { state.priority = Number(value) || 0; touch(); } });
  const startControl = kit.segmented({ role: 'radiogroup', ariaLabel: t('fieldStart'), items: [{ id: 'triage', title: t('startTriage') }, { id: 'ready', title: t('startReady') }], value: state.start, onChange: (value) => { state.start = value; syncHelp(); touch(); } });
  const startField = kit.field({ label: t('fieldStart'), control: startControl });
  const row = h('div', { class: 'hs-kb-form-row' }, kit.field({ label: t('fieldAgent'), control: agentPopup }).el, kit.field({ label: t('fieldPriority'), control: priorityPopup }).el);

  function syncHelp() {
    if (state.start === 'triage') startField.setHelp(t('startTriageHelp'));
    else if (state.agent) startField.setHelp(t('startReadyAgentHelp', { agent: state.agent }));
    else startField.setHelp(t('startReadyHelp'));
  }
  syncHelp();

  const form = h('div', { class: 'hs-kb-form' }, titleField.el, bodyField.el, row, startField.el);
  let answer = null;
  let created = false;
  const sheet = kit.sheet({
    title: t('newCardTitle'),
    subtitle: boardName ? t('newCardSubtitle', { board: boardName }) : '',
    body: form,
    size: 'medium',
    isDirty: () => !ctx.readOnly && !created && newCardDirty(state, initial),
    dirtyLabel: t('unsavedCard'),
    dirtyWhere: t('unsavedWhere'),
    actions: [
      { id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' },
      { id: 'create', label: t('createCard'), kind: 'primary', isDefault: true, disabled: ctx.readOnly },
    ],
    onAction: async (id) => {
      if (id !== 'create') return true;
      const title = state.title.trim();
      if (!title) { titleField.setError(t('fieldTitleRequired')); titleInput.focus(); return false; }
      const payload = { title, priority: state.priority, triage: state.start === 'triage' };
      if (state.body.trim()) payload.body = state.body.trim();
      if (state.agent) payload.assignee = state.agent;
      try {
        answer = await create(payload);
        created = true;
        return true;
      } catch (error) {
        titleField.setError(String(error?.message || kit.errorTitle(error)));
        return false;
      }
    },
  });
  if (ctx.readOnly) sheet.setActionDisabled('create', true, kit.readOnlyReason());
  const result = sheet.result.then((value) => (value === 'create' ? answer : null));
  return { result, sheet };
}
