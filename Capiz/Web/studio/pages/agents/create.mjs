// Capiz › Agents › New agent (DESIGN §6.9, routines-agents §3.4.3). A sheet: name (checked as you type
// against Hermes' rule and the names already taken), description, and where to start (blank, with or without Hermes'
// built-in skills, or a copy of an agent's settings and skills). Create sends
//   profiles.create {name, description?, clone_from? | no_skills?, no_alias:true}
// (no ~/.local/bin wrapper; DESIGN §9 default) and shows an Activity sheet: it can take up to two minutes while Hermes
// copies skills and sets up default plugins. A refusal (4062: the name is taken, reserved, the copy source is gone)
// creates nothing, so the form opens again with the reason under the name; a 5062 may have made part of the agent, so
// the roster is re-read. After a create, identify is refreshed (re-tried for a while: a new agent can take a few
// seconds before Hermes serves it) and the new agent is selected.
// Stage 3 (T2 s3-card; DESIGN-3 §6.4): with the agent card on, this is only an opener of the card in create mode (the
// one create flow in Capiz: name, shown as, description, picture, start from, skills; the card sends profiles.create
// through lib/agent-identity-write.mjs createAgentParams with no_alias:true). The sheet below stays for the flag off.

import { isAbort } from '../../api.mjs';
import * as logic from './logic.mjs';
import { nameError } from './actions.mjs';

const CREATE_TIMEOUT_MS = 300_000;


export function openCreate(env, initial = {}) {
  const { ctx } = env;
  if (ctx.readOnly) return Promise.resolve(null);
  if (env.cardOn?.() === true) return openCreateCard(env);
  return openCreateSheet(env, initial);
}

/** The agent card in create mode; the page selects the new agent (hs:team-changed also re-reads the roster). */
async function openCreateCard(env) {
  const answer = await env.openCard({ create: true });
  if (answer?.created) await env.refreshRoster({ select: answer.created, confirmDirty: false });
  return answer?.created ? { name: answer.created, served: answer.served !== false, warnings: [] } : null;
}

function openCreateSheet(env, initial = {}) {
  const { ctx, t } = env;
  const { kit } = ctx;
  const h = kit.h;
  const rows = env.rows();
  const existing = rows.map((row) => row.name);

  const nameInput = kit.textInput({ value: initial.name || '', placeholder: t('namePlaceholder') });
  nameInput.el.setAttribute('autocapitalize', 'off');
  nameInput.el.setAttribute('spellcheck', 'false');
  nameInput.el.classList.add('hs-ag-name-input');
  const nameField = kit.field({ label: t('fieldName'), help: t('nameHelp'), control: nameInput });
  const descInput = kit.textInput({ value: initial.description || '', multiline: true, rows: 2, placeholder: t('descriptionPlaceholder') });
  const descField = kit.field({ label: t('fieldDescriptionOptional'), control: descInput });

  let start = initial.start || 'blank';
  const startItems = [{ id: 'blank', title: t('startBlank') }, { separator: true }, ...rows.filter((row) => row.served !== false).map((row) => ({ id: `copy:${row.name}`, title: t('startCopy', { name: row.name }) }))];
  if (!startItems.some((item) => item.id === start)) start = 'blank';
  const startPopup = kit.popup({ label: t('fieldStart'), items: startItems, value: start, ariaLabel: t('fieldStart'), onChange: (id) => { start = id; renderStart(); } });
  const skillsToggle = kit.toggle({ checked: initial.skills !== false, label: t('startSkills') });
  const skillsRow = h('label', { class: 'hs-ag-inline-toggle' }, skillsToggle.el, h('span', { text: t('startSkills') }));
  const startNote = h('p', { class: 'hs-k-field-help hs-ag-start-note' });
  const startField = h('div', { class: 'hs-k-field' }, h('span', { class: 'hs-k-field-label', text: t('fieldStart') }), startPopup.el, skillsRow, startNote);

  const effects = h('div', { class: 'hs-ag-effects' },
    h('p', { class: 'hs-ag-effects-title', text: t('createEffectsTitle') }),
    h('ul', { class: 'hs-k-confirm-bullets' }, h('li', { text: t('createEffectFolder') }), h('li', { text: t('createEffectSkills') }), h('li', { text: t('createEffectKeys') }), h('li', { text: t('createEffectServe') })));
  const formError = h('div', { class: 'hs-ag-form-error', hidden: true });

  function renderStart() {
    const copying = start.startsWith('copy:');
    skillsRow.hidden = copying;
    startNote.textContent = copying ? t('startCopyNote', { name: start.slice(5) }) : t('startBlankNote');
  }
  renderStart();

  let sheet = null;
  const check = ({ show = true } = {}) => {
    const verdict = logic.validateName(nameInput.value, { existing });
    if (show) nameField.setError(nameInput.value.trim() || verdict.code !== 'empty' ? (verdict.ok ? null : nameError(t, verdict)) : null);
    sheet?.setActionDisabled('create', !verdict.ok);
    return verdict;
  };
  nameInput.el.addEventListener('input', () => check());

  function showError(message) {
    formError.hidden = !message;
    formError.replaceChildren(...(message ? [kit.icon('error', { size: 13 }), h('span', { text: message })] : []));
  }
  if (initial.error) {
    if (initial.errorField === 'name') nameField.setError(initial.error);
    else showError(initial.error);
  }

  return new Promise((resolve) => {
    sheet = kit.sheet({
      title: t('createTitle'),
      subtitle: t('createSubtitle'),
      body: [h('div', { class: 'hs-ag-form' }, nameField.el, descField.el, startField, effects, formError)],
      size: 'medium',
      actions: [{ id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' }, { id: 'create', label: t('createConfirm'), kind: 'primary', disabled: true }],
      onAction: (id) => {
        if (id !== 'create') return true;
        const verdict = check();
        if (!verdict.ok) return false;
        return true;
      },
    });
    check({ show: Boolean(initial.name) && !initial.error });
    if (initial.error && initial.errorField === 'name') { nameField.setError(initial.error); sheet.setActionDisabled('create', !logic.validateName(nameInput.value, { existing }).ok); }
    sheet.result.then((choice) => {
      if (choice !== 'create') { resolve(null); return; }
      const request = {
        name: nameInput.value.trim(),
        description: descInput.value.trim(),
        start,
        skills: skillsToggle.checked,
      };
      resolve(runCreate(env, request));
    });
  });
}

/** Send profiles.create with an Activity sheet; on a refusal open the form again with the reason. */
async function runCreate(env, request) {
  const { ctx, t } = env;
  const { kit } = ctx;
  const params = { name: request.name, no_alias: true };
  if (request.description) params.description = request.description;
  if (request.start.startsWith('copy:')) params.clone_from = request.start.slice(5);
  else if (!request.skills) params.no_skills = true;

  let hidden = false;
  let finished = false;
  const act = kit.activity({
    title: t('creatingTitle', { name: request.name }),
    phases: [
      { afterMs: 0, text: t('createPhaseFolder') },
      { afterMs: 2500, text: request.start.startsWith('copy:') ? t('createPhaseCopy', { name: request.start.slice(5) }) : t('createPhaseSkills') },
      { afterMs: 7000, text: t('createPhasePlugins') },
      { afterMs: 30000, text: t('createPhaseSlow') },
    ],
    onHide: () => { hidden = true; env.setActivity?.(finished ? 0 : 1, request.name); },
  });
  env.setActivity?.(1, request.name);
  const done = () => { finished = true; env.setActivity?.(0, request.name); };

  let answer;
  try {
    answer = await ctx.api.rpc('profiles.create', params, { timeoutMs: CREATE_TIMEOUT_MS });
  } catch (error) {
    done();
    if (isAbort(error)) { act.close(); return null; }
    const message = error?.fullMessage ?? error?.message ?? '';
    if (error?.code === 4062 || error?.code === 4061) {
      // Nothing was created: back to the form with the reason.
      act.close();
      const kind = logic.createRefusalKind(error);
      return openCreateSheet(env, {
        name: request.name,
        description: request.description,
        start: request.start,
        skills: request.skills,
        error: kind === 'exists' ? t('nameExistsServer', { name: request.name }) : message || t('createRefused'),
        errorField: kind === 'exists' || kind === 'name' ? 'name' : 'form',
      });
    }
    if (error?.kind === 'timeout') {
      act.done({ ok: false, title: t('createStillWorking'), detail: t('createStillWorkingDetail'), sheetTitle: t('createStillWorking') });
      void env.refreshRoster();
      return null;
    }
    act.done({ ok: false, title: error?.code === 5062 ? t('createPartial', { name: request.name }) : kit.errorTitle(error), detail: message, sheetTitle: t('createFailedTitle', { name: request.name }) });
    if (hidden) ctx.toast({ kind: 'error', title: t('createFailedToast', { name: request.name }), detail: message });
    void env.refreshRoster();
    return null;
  }

  act.setPhase(t('createPhaseServe', { name: request.name }));
  // Show it in the list right away (as Starting… until Hermes serves it), then wait for identify to name it.
  await env.refreshRoster({ select: request.name, confirmDirty: false });
  const served = await env.actions.waitForServed((names) => names.includes(request.name), { attempts: 20, delayMs: 1000 });
  done();
  await env.refreshRoster({ select: request.name, confirmDirty: false });
  void ctx.app.refreshAgents?.(); // the chat's Bot Mode deck lists the new agent (HOOKS.md "__hsApp")
  const warnings = Array.isArray(answer?.warnings) ? answer.warnings.map((item) => String(item || '').trim()).filter(Boolean) : [];
  const details = [];
  if (!served) details.push(t('createNotServedYet'));
  if (warnings.length) details.push(t('createWarnings', { list: warnings.join(' · ') }));
  act.done({
    ok: true,
    title: t('createdTitle', { name: request.name }),
    detail: details.join(' ') || t('createdDetail'),
    actions: [{ label: t('chatWith', { name: request.name }), kind: 'secondary', onClick: (sheet) => { sheet.close('done'); env.actions.chatWith({ name: request.name }); } }],
    sheetTitle: t('createdSheetTitle'),
  });
  if (hidden) ctx.toast({ kind: warnings.length ? 'warning' : 'success', title: t('createdTitle', { name: request.name }), detail: warnings.length ? warnings.join(' · ') : '' });
  return { name: request.name, warnings, served };
}
