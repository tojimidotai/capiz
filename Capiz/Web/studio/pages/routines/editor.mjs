// Capiz › Routines: the editor sheet (DESIGN §6.7 "Editor (sheet, large) and templates").
//   New:  Start from (Blank | Template); Name, Agent, Schedule builder (Once … Custom) with a next-runs preview,
//         Instruction, Send results to (Inbox by default), Advanced (model, missed runs, time zone).
//         Save routine → POST /api/cron/jobs?profile=<agent>; Save paused → GET /api/cron/jobs/paused/{uuid}?profile=
//         then POST …/paused/{uuid}?profile=&expected_profile=&expected_install= with paused:true.
//         Template → POST /api/cron/blueprints/instantiate?profile=<agent> {blueprint, values} (K5: always the agent).
//   Edit: the same form (agent locked) → PUT /api/cron/jobs/{id}?profile=<owner> {updates: only what changed}.
// Hermes' validation messages land under the field they are about (schedule help keeps its lines); anything else
// shows in a callout at the bottom. In the read-only test the sheet opens (targets and templates load: Tier A reads)
// but nothing can be saved.
// Stage 3 (D1 s3-adopt, DESIGN-3 §10.1): the sheet joins the unsaved-changes list while what it would save differs from
// how it opened, or a template has been picked ("Routines: New routine isn't saved.").

import { isAbort } from '../../api.mjs';
import {
  BUILDER_KINDS, WEEK_ORDER, defaultBuilder, scheduleToBuilder, builderToSchedule, validateBuilder, previewBuilder,
  weekdayName, isValidZone, localZone, describeBuilder,
} from './schedule.mjs';
import { fieldForError, templateFieldForError, deliverTokens } from './store.mjs';
import { whenText } from './words.mjs';
import { createAgentPicker, createDeliveryPicker } from './pickers.mjs';
import { createTemplatePicker, createTemplateForm } from './templates.mjs';

const KIND_KEYS = { once: 'kindOnce', hourly: 'kindHourly', daily: 'kindDaily', weekdays: 'kindWeekdays', weekly: 'kindWeekly', monthly: 'kindMonthly', custom: 'kindCustom' };
const BUILDER_ERRORS = { time: 'errTime', date: 'errDate', past: 'errPast', days: 'errDays', dom: 'errDom', minute: 'errMinute', empty: 'errCustom' };

function randomUuid() {
  try { if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID(); } catch { /* fall through */ }
  const bytes = new Uint8Array(16);
  try { globalThis.crypto.getRandomValues(bytes); } catch { for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256); }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The PUT updates between a routine and the editor's values (only what changed). Exported for the node tests. */
export function diffUpdates(job, values) {
  const updates = {};
  if (values.name !== job.rawName && !(values.name === '' && !job.rawName)) updates.name = values.name;
  if (!job.noAgent && values.prompt !== job.prompt) updates.prompt = values.prompt;
  if (values.schedule && values.schedule !== values.originalSchedule) updates.schedule = values.schedule;
  const before = deliverTokens(job.deliver).slice().sort().join(',');
  const after = deliverTokens(values.deliver).slice().sort().join(',');
  if (before !== after) updates.deliver = values.deliver;
  if (values.catchUp !== job.catchUp) updates.catch_up = values.catchUp;
  if ((values.timezone || '') !== (job.timezone || '')) updates.timezone = values.timezone || null;
  if (job.model && values.model === 'default') { updates.model = null; updates.provider = null; }
  return updates;
}

/**
 * What the editor would save, as one comparable string (agent, name, instruction, schedule, delivery, missed runs, time
 * zone, model). Exported for the node tests.
 */
export function routineSnapshot({ agent = '', name = '', prompt = '', schedule = '', deliver = [], catchUp = null, timezone = '', model = '' } = {}) {
  return JSON.stringify([
    String(agent || ''), String(name || '').trim(), String(prompt || '').trim(), String(schedule || ''),
    (Array.isArray(deliver) ? deliver : []).map(String).sort(), catchUp === true ? 'run' : catchUp === false ? 'skip' : '',
    String(timezone || '').trim(), String(model || ''),
  ]);
}

/** DESIGN-3 §10.1: unsaved when the form differs from how it opened, or a template form is showing. For node tests. */
export function routineEditorDirty({ initial = null, current = null, view = 'blank' } = {}) {
  if (view === 'template-form') return true;
  return typeof initial === 'string' && typeof current === 'string' && initial !== current;
}

/**
 * openEditor({ ctx, t, mode: 'new'|'edit', job, profile, start: 'blank'|'template', preset: { kind, template },
 *              loadTargets(profile), loadBlueprints(profile), onSaved(job, info) }) → the sheet's result promise.
 */
export function openEditor({ ctx, t, mode = 'new', job = null, profile, start = 'blank', preset = null, loadTargets, loadBlueprints, onSaved }) {
  const { kit } = ctx;
  const h = kit.h;
  const editing = mode === 'edit' && job;
  const zone = localZone();
  const st = {
    view: !editing && start === 'template' ? 'templates' : 'blank',
    agent: editing ? job.profile : (profile || ctx.api.scope.get() || 'default'),
    builder: editing ? scheduleToBuilder(job.schedule, { zone }) : { ...defaultBuilder({ zone }), ...(preset?.kind ? { kind: preset.kind } : {}) },
    name: editing ? job.rawName : '',
    prompt: editing ? job.prompt : '',
    skills: editing ? job.skills : [],
    noAgent: editing ? job.noAgent : false,
    deliver: editing ? job.deliver : ['inbox'],
    catchUp: editing ? job.catchUp : null,
    timezone: editing ? job.timezone : '',
    model: editing && job.model ? 'keep' : 'default',
    bp: null,
    saving: false,
  };
  if (!editing && preset?.kind === 'weekly') st.builder.days = [1, 3, 5];
  const originalSchedule = editing ? builderToSchedule(scheduleToBuilder(job.schedule, { zone })) : '';

  // ---------- shared chrome ----------
  const readOnlyNote = ctx.readOnly ? kit.infoCallout({ tone: 'neutral', icon: 'lock', title: ctx.common('readOnlyCapsule'), text: t('readOnlyEditorNote') }) : null;
  const startSeg = editing ? null : kit.segmented({
    items: [{ id: 'blank', title: t('startBlank') }, { id: 'template', title: t('startTemplate') }],
    value: st.view === 'blank' ? 'blank' : 'template',
    role: 'radiogroup',
    ariaLabel: t('startFrom'),
    onChange: (id) => { if (id === 'blank') showBlank(); else void showTemplates(); },
  });
  const startRow = startSeg ? h('div', { class: 'hs-rt-start' }, h('span', { class: 'hs-rt-start-label', text: t('startFrom') }), startSeg.el) : null;
  const slot = h('div', { class: 'hs-rt-editor-slot' });
  const errorSlot = h('div', { class: 'hs-rt-editor-error', hidden: true });
  const body = h('div', { class: 'hs-rt-editor' }, readOnlyNote, startRow, slot, errorSlot);

  const actions = editing
    ? [{ id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' }, { id: 'save', label: t('saveChanges'), kind: 'primary' }]
    : [{ id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' }, { id: 'paused', label: t('savePaused'), kind: 'secondary' }, { id: 'save', label: t('saveRoutine'), kind: 'primary' }];
  let initialSnapshot = null; // set once the first view is built (below)
  let savedOnce = false;
  const snapshotNow = () => routineSnapshot({
    agent: st.agent, name: st.name, prompt: st.prompt, schedule: builderToSchedule(st.builder) || '',
    deliver: form ? form.delivery.tokens() : deliverTokens(st.deliver), catchUp: st.catchUp, timezone: st.timezone, model: st.model,
  });
  const sheet = kit.sheet({
    title: editing ? t('editorEditTitle', { name: job.name }) : t('editorNewTitle'),
    size: 'large',
    body,
    actions,
    onAction: (id) => onAction(id),
    isDirty: () => !ctx.readOnly && !savedOnce && routineEditorDirty({ initial: initialSnapshot, current: initialSnapshot === null ? null : snapshotNow(), view: st.view }),
    dirtyLabel: editing ? t('unsavedEdit', { name: kit.cleanText(job.name, 32) }) : t('unsavedNew'),
    dirtyWhere: t('unsavedWhere'),
  });
  sheet.el.classList.add('hs-rt-editor-sheet');
  const pausedButton = sheet.button('paused');
  if (pausedButton) pausedButton.set({ title: t('savePausedTip') });

  function syncActions() {
    const save = sheet.button('save');
    if (pausedButton) pausedButton.el.hidden = st.view !== 'blank';
    if (save) save.setLabel(editing ? t('saveChanges') : (st.view === 'blank' ? t('saveRoutine') : t('templateCreate')));
    const noTemplate = st.view === 'templates';
    if (ctx.readOnly) {
      for (const id of ['save', 'paused']) sheet.setActionDisabled(id, true, ctx.common('readOnlyReason'));
    } else {
      sheet.setActionDisabled('save', noTemplate, '');
      sheet.setActionDisabled('paused', false, '');
    }
  }

  function showError(error) {
    if (!error) { errorSlot.hidden = true; errorSlot.replaceChildren(); return; }
    errorSlot.hidden = false;
    errorSlot.replaceChildren(kit.infoCallout({ tone: 'danger', title: st.view === 'blank' ? t('editorError') : t('templateError'), text: [kit.errorTitle(error), error?.message].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · ') }));
    errorSlot.scrollIntoView?.({ block: 'nearest' });
  }

  // ---------- blank form ----------
  let form = null;
  function buildBlank() {
    const fields = {};
    const nameInput = kit.textInput({ value: st.name, placeholder: t('fieldNamePlaceholder'), onInput: (v) => { st.name = v; } });
    fields.name = kit.field({ label: t('fieldName'), help: t('fieldNameHelp'), control: nameInput });

    const agent = createAgentPicker({ ctx, t, value: st.agent, locked: Boolean(editing), onChange: (name) => { st.agent = name; delivery.setProfile(name); } });

    // Schedule builder
    const sub = h('div', { class: 'hs-rt-sched-sub' });
    const preview = h('p', { class: 'hs-rt-preview', attrs: { 'aria-live': 'polite' } });
    const kindSeg = kit.segmented({
      items: BUILDER_KINDS.map((id) => ({ id, title: t(KIND_KEYS[id]) })),
      value: st.builder.kind,
      role: 'radiogroup',
      ariaLabel: t('fieldSchedule'),
      onChange: (id) => { st.builder.kind = id; renderSub(); updatePreview(); fields.schedule.setError(null); },
    });
    kindSeg.el.classList.add('hs-rt-kinds');
    const scheduleControl = h('div', { class: 'hs-rt-sched-box' }, kindSeg.el, sub, preview);
    fields.schedule = kit.field({ label: t('fieldSchedule'), control: scheduleControl });
    fields.schedule.el.classList.add('hs-rt-field-schedule');

    const inline = (label, control) => h('label', { class: 'hs-rt-inline' }, h('span', { class: 'hs-rt-inline-label', text: label }), control.el || control);
    const timeInput = () => {
      const input = kit.textInput({ value: st.builder.time, type: 'time', onInput: (v) => { st.builder.time = v; updatePreview(); } });
      input.el.classList.add('hs-rt-time');
      input.el.required = true;
      return input;
    };
    function renderSub() {
      const b = st.builder;
      const parts = [];
      if (b.kind === 'once') {
        const date = kit.textInput({ value: b.date, type: 'date', onInput: (v) => { b.date = v; updatePreview(); } });
        date.el.classList.add('hs-rt-date');
        parts.push(inline(t('labelDate'), date), inline(t('labelAt'), timeInput()));
      } else if (b.kind === 'hourly') {
        const minute = kit.textInput({ value: String(b.minute ?? 0), type: 'number', onInput: (v) => { b.minute = v === '' ? '' : Number(v); updatePreview(); } });
        minute.el.classList.add('hs-rt-num');
        minute.el.min = '0';
        minute.el.max = '59';
        parts.push(inline(t('labelMinute'), minute));
      } else if (b.kind === 'weekly') {
        const days = h('div', { class: 'hs-rt-days', role: 'group', aria: { label: t('labelDays') } });
        const paintDays = () => {
          days.replaceChildren(...WEEK_ORDER.map((d) => {
            const on = (b.days || []).includes(d);
            return h('button', {
              class: ['hs-rt-day', on && 'is-on'],
              aria: { pressed: String(on), label: weekdayName(d) },
              title: weekdayName(d),
              text: weekdayName(d, undefined, 'narrow'),
              on: { click: () => { b.days = on ? b.days.filter((x) => x !== d) : [...(b.days || []), d]; paintDays(); updatePreview(); fields.schedule.setError(null); } },
            });
          }));
        };
        paintDays();
        parts.push(inline(t('labelAt'), timeInput()), h('div', { class: 'hs-rt-inline' }, h('span', { class: 'hs-rt-inline-label', text: t('labelDays') }), days));
      } else if (b.kind === 'monthly') {
        const dom = kit.textInput({ value: String(b.dom ?? 1), type: 'number', onInput: (v) => { b.dom = v === '' ? '' : Number(v); updatePreview(); } });
        dom.el.classList.add('hs-rt-num');
        dom.el.min = '1';
        dom.el.max = '31';
        parts.push(inline(t('labelDayOfMonth'), dom), inline(t('labelAt'), timeInput()));
      } else if (b.kind === 'custom') {
        const custom = kit.textInput({ value: b.custom, mono: true, placeholder: t('customPlaceholder'), onInput: (v) => { b.custom = v; updatePreview(); } });
        custom.el.classList.add('hs-rt-custom');
        parts.push(h('div', { class: 'hs-rt-custom-wrap' }, custom.el, h('p', { class: 'hs-rt-help', text: t('customHelp') })));
      } else {
        parts.push(inline(t('labelAt'), timeInput()));
      }
      sub.replaceChildren(...parts);
    }
    function previewZone() {
      return st.timezone && isValidZone(st.timezone) ? st.timezone : zone;
    }
    function updatePreview() {
      const z = previewZone();
      const words = describeBuilder(st.builder, { t, zone: z });
      const result = previewBuilder(st.builder, { count: 3, zone: z });
      const fmtRun = (ms) => {
        try {
          return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: z }).format(new Date(ms));
        } catch { return whenText(ms, { t }); }
      };
      let line;
      if (!builderToSchedule(st.builder)) line = '';
      else if (!result.known) line = t('previewUnknown');
      else if (!result.runs.length) line = t('previewNone');
      else if (st.builder.kind === 'once' || result.runs.length === 1) line = t('nextRunOnce', { when: fmtRun(result.runs[0]) });
      else line = t('nextRuns', { list: result.runs.map(fmtRun).join(' · ') });
      const zoneNote = st.timezone && isValidZone(st.timezone) ? ` ${t('previewZone', { zone: st.timezone })}` : '';
      preview.replaceChildren(...[
        words && !words.mono ? h('strong', { class: 'hs-rt-preview-words', text: words.text }) : null,
        line ? h('span', { class: 'hs-rt-preview-runs', text: `${line}${zoneNote}` }) : null,
      ].filter(Boolean));
      preview.hidden = !line && !words;
    }

    // Instruction
    let instructionField;
    if (st.noAgent) {
      instructionField = { el: h('div', { class: 'hs-k-field' }, h('span', { class: 'hs-k-field-label', text: t('fieldInstruction') }), h('p', { class: 'hs-rt-note' }, ctx.kit.icon('terminal', { size: 13 }), h('span', { text: t('instructionScript', { script: job?.script || '—' }) }))), setError() {} };
    } else {
      const prompt = kit.textInput({ value: st.prompt, multiline: true, rows: 5, placeholder: t('fieldInstructionPlaceholder'), onInput: (v) => { st.prompt = v; } });
      prompt.el.classList.add('hs-rt-prompt');
      instructionField = kit.field({
        label: st.skills.length ? t('fieldInstructionOptional') : t('fieldInstruction'),
        help: st.skills.length ? t('instructionSkillsHelp', { skills: ctx.fmt.list(st.skills) }) : '',
        control: prompt,
      });
    }
    fields.instruction = instructionField;

    const delivery = createDeliveryPicker({ ctx, t, profile: st.agent, tokens: st.deliver, noAgent: st.noAgent, loadTargets });
    fields.deliver = delivery;

    // Advanced
    const modelItems = [{ id: 'default', title: t('modelDefault') }];
    if (editing && job.model) modelItems.push({ id: 'keep', title: t('modelKeep', { model: job.model }) });
    const model = kit.popup({ label: t('fieldModel'), items: modelItems, value: st.model, onChange: (id) => { st.model = id; } });
    if (modelItems.length < 2) model.setDisabled(true, t('modelHelp'));
    fields.model = kit.field({ label: t('fieldModel'), help: t('modelHelp'), control: model });
    const missed = kit.popup({
      label: t('fieldMissed'),
      items: [{ id: 'default', title: t('missedDefault') }, { id: 'run', title: t('missedRun') }, { id: 'skip', title: t('missedSkip') }],
      value: st.catchUp === true ? 'run' : st.catchUp === false ? 'skip' : 'default',
      onChange: (id) => { st.catchUp = id === 'run' ? true : id === 'skip' ? false : null; },
    });
    fields.missed = kit.field({ label: t('fieldMissed'), help: t('missedHelp'), control: missed });
    const tz = kit.textInput({ value: st.timezone, placeholder: zone ? `${t('timezonePlaceholder')} (${zone})` : t('timezonePlaceholder'), onInput: (v) => { st.timezone = v.trim(); fields.timezone.setError(null); updatePreview(); } });
    tz.el.setAttribute('spellcheck', 'false');
    fields.timezone = kit.field({ label: t('fieldTimezone'), help: t('timezoneHelp'), control: tz });
    const advancedOpen = Boolean(editing && (job.model || job.catchUp !== null || job.timezone));
    const advanced = h('details', { class: 'hs-rt-advanced', attrs: advancedOpen ? { open: true } : {} },
      h('summary', { class: 'hs-rt-advanced-summary' }, kit.icon('chevron-right', { size: 11 }), h('span', { text: t('advanced') })),
      h('div', { class: 'hs-rt-advanced-body' }, fields.model.el, fields.missed.el, fields.timezone.el));

    renderSub();
    updatePreview();
    const el = h('div', { class: 'hs-k-form hs-rt-form' }, fields.name.el, agent.el, fields.schedule.el, instructionField.el, delivery.el, advanced);
    return { el, fields, delivery, agent, focus: () => nameInput.focus() };
  }

  function showBlank() {
    st.view = 'blank';
    startSeg?.set('blank');
    showError(null);
    form = buildBlank();
    slot.replaceChildren(form.el);
    syncActions();
  }

  // ---------- templates ----------
  let picker = null;
  let templateForm = null;
  async function showTemplates({ pick } = {}) {
    st.view = 'templates';
    startSeg?.set('template');
    showError(null);
    templateForm = null;
    syncActions();
    slot.replaceChildren(kit.skeleton({ kind: 'cards', count: 6 }));
    const agentAtLoad = st.agent;
    let list;
    try {
      list = await loadBlueprints(agentAtLoad);
    } catch (error) {
      if (isAbort(error) || st.view !== 'templates') return;
      slot.replaceChildren(kit.errorState({ error, onRetry: () => { void showTemplates(); } }));
      return;
    }
    if (st.view !== 'templates') return;
    picker = createTemplatePicker({ ctx, t, blueprints: list, onPick: (bp) => showTemplateForm(bp) });
    slot.replaceChildren(picker.el);
    const wanted = pick ? list.find((bp) => bp.key === pick) : null;
    if (wanted) showTemplateForm(wanted);
  }

  function showTemplateForm(bp) {
    st.view = 'template-form';
    st.bp = bp;
    showError(null);
    templateForm = createTemplateForm({
      ctx, t, bp, profile: st.agent, loadTargets,
      onBack: () => { st.view = 'templates'; templateForm = null; slot.replaceChildren(picker?.el || h('div')); showError(null); syncActions(); },
      onAgent: (name) => { st.agent = name; },
      onEditNormal: (template, { agent, deliver }) => {
        const prefill = template.prefill || {};
        st.agent = agent || st.agent;
        st.name = String(prefill.name || template.title || '');
        st.prompt = String(prefill.prompt || '');
        st.skills = Array.isArray(prefill.skills) ? prefill.skills.map(String) : [];
        st.deliver = deliver && deliver.length ? deliver : ['inbox'];
        st.builder = prefill.schedule ? scheduleToBuilder({ kind: 'cron', expr: String(prefill.schedule) }, { zone }) : defaultBuilder({ zone });
        showBlank();
      },
    });
    slot.replaceChildren(templateForm.el);
    syncActions();
  }

  // ---------- saving ----------
  function clearFieldErrors() {
    if (!form) return;
    for (const field of Object.values(form.fields)) field?.setError?.(null);
  }

  function validateBlank() {
    clearFieldErrors();
    let ok = true;
    const problem = validateBuilder(st.builder, { zone: st.timezone && isValidZone(st.timezone) ? st.timezone : zone });
    if (problem && !(editing && problem.code === 'past' && builderToSchedule(st.builder) === originalSchedule)) {
      form.fields.schedule.setError(t(BUILDER_ERRORS[problem.code] || 'errCustom'));
      ok = false;
    }
    if (!st.noAgent && !st.skills.length && !String(st.prompt || '').trim()) {
      form.fields.instruction.setError(t('errInstruction'));
      ok = false;
    }
    if (st.timezone && !isValidZone(st.timezone)) {
      form.fields.timezone.setError(t('errTimezone'));
      form.el.querySelector('.hs-rt-advanced')?.setAttribute('open', '');
      ok = false;
    }
    if (!ok) form.el.querySelector('.hs-k-field.has-error')?.scrollIntoView?.({ block: 'nearest' });
    return ok;
  }

  function placeError(error) {
    const message = String(error?.message || '');
    if ((error?.kind === 'invalid' || error?.kind === 'refused') && form) {
      const target = fieldForError(message);
      const fieldMap = { schedule: 'schedule', instruction: 'instruction', deliver: 'deliver', timezone: 'timezone', name: 'name', model: 'model' };
      const field = target ? form.fields[fieldMap[target]] : null;
      if (field && typeof field.setError === 'function' && !(target === 'instruction' && st.noAgent)) {
        field.setError(message);
        if (target === 'timezone' || target === 'model') form.el.querySelector('.hs-rt-advanced')?.setAttribute('open', '');
        (field.el || field.field?.el)?.scrollIntoView?.({ block: 'nearest' });
        return;
      }
    }
    showError(error);
  }

  function createBody() {
    const out = { schedule: builderToSchedule(st.builder), prompt: String(st.prompt || '').trim(), deliver: form.delivery.value() };
    const name = String(st.name || '').trim();
    if (name) out.name = name;
    if (st.skills.length) out.skills = [...st.skills];
    if (st.catchUp !== null) out.catch_up = st.catchUp;
    if (st.timezone) out.timezone = st.timezone;
    return out;
  }

  async function saveBlank(paused) {
    if (!validateBlank()) return false;
    showError(null);
    const agent = st.agent;
    try {
      let saved;
      if (editing) {
        const updates = diffUpdates(job, {
          name: String(st.name || '').trim(), prompt: String(st.prompt || '').trim(), schedule: builderToSchedule(st.builder), originalSchedule,
          deliver: form.delivery.value(), catchUp: st.catchUp, timezone: st.timezone, model: st.model,
        });
        if (!Object.keys(updates).length) return true;
        saved = await ctx.api.rest(`/api/cron/jobs/${encodeURIComponent(job.id)}`, { method: 'PUT', profile: job.profile, body: { updates } });
        onSaved?.(saved, { mode: 'edit', profile: job.profile });
        return true;
      }
      const body = createBody();
      if (paused) {
        const draft = randomUuid();
        const target = await ctx.api.rest(`/api/cron/jobs/paused/${draft}`, { profile: agent });
        saved = await ctx.api.rest(`/api/cron/jobs/paused/${draft}`, {
          method: 'POST', profile: agent,
          query: { expected_profile: target?.profile || agent, expected_install: target?.install_id || '' },
          body: { ...body, paused: true },
        });
      } else {
        saved = await ctx.api.rest('/api/cron/jobs', { method: 'POST', profile: agent, body });
      }
      onSaved?.(saved, { mode: 'new', paused, profile: agent });
      return true;
    } catch (error) {
      if (isAbort(error)) return false;
      if (error?.status === 424 && error?.detail?.detail?.job_saved) {
        onSaved?.({ id: error.detail.detail.job_id, profile: agent }, { mode: 'new', paused, profile: agent, warning: error.detail.detail.error });
        return true;
      }
      placeError(error);
      return false;
    }
  }

  async function saveTemplate() {
    if (!templateForm || !st.bp) return false;
    templateForm.clearErrors();
    showError(null);
    const agent = templateForm.agent();
    try {
      const saved = await ctx.api.rest('/api/cron/blueprints/instantiate', { method: 'POST', profile: agent, body: { blueprint: st.bp.key, values: templateForm.values() } });
      onSaved?.(saved, { mode: 'template', profile: agent, template: st.bp.key });
      return true;
    } catch (error) {
      if (isAbort(error)) return false;
      if (error?.status === 424 && error?.detail?.detail?.job_saved) {
        onSaved?.({ id: error.detail.detail.job_id, profile: agent }, { mode: 'template', profile: agent, warning: error.detail.detail.error });
        return true;
      }
      const name = error?.kind === 'invalid' ? templateFieldForError(error.message, templateForm.fieldNames) : null;
      if (name && templateForm.setFieldError(name, error.message)) return false;
      showError(error);
      return false;
    }
  }

  function onAction(id) {
    if (id === 'cancel') return true;
    if (ctx.readOnly) return false;
    if (st.view === 'templates') return false;
    const done = st.view === 'template-form' ? saveTemplate() : saveBlank(id === 'paused');
    return Promise.resolve(done).then((ok) => { if (ok) savedOnce = true; return ok; });
  }

  // ---------- start ----------
  if (st.view === 'templates') void showTemplates({ pick: preset?.template });
  else showBlank();
  syncActions();
  initialSnapshot = snapshotNow();

  return { result: sheet.result, sheet, state: st, showTemplates, showTemplateForm, showBlank, currentView: () => st.view };
}
