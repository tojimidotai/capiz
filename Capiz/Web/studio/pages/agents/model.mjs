// Capiz › Agents › Model (DESIGN §6.9): the agent's main model and its helper models.
//   Main model: a grouped pop-up from model.options {profile:<agent>} (one section per provider) →
//     profiles.configure {name, model, provider}; when Hermes answers confirm_required, its message is shown and the
//     change is sent again with confirm_expensive_model:true only after the user agrees (routines-agents §3.4.1).
//     model.options is Tier B2 in the read-only test (it can warm provider catalogs with stored keys), so below B2 it
//     is never sent: the current model shows from the roster and the list shows the read-only state.
//   Helper models (GET /api/model/auxiliary) and Mixture of Agents (GET /api/model/moa): read-only summaries.
//   Stage 3 (T2 s3-card; DESIGN-3 §10.2), with the agent card on: the pop-up's items are friendly names with
//   "{raw id} · {provider}" as their subtitle (native NSMenuItem.subtitle); keys and the ✓ are unchanged.

import { isAbort } from '../../api.mjs';
import * as logic from './logic.mjs';

const AUX_KEYS = {
  vision: 'auxVision', compression: 'auxCompression', approval: 'auxApproval', mcp: 'auxMcp', title_generation: 'auxTitles',
  review: 'auxReview', voice_chat: 'auxVoice', triage_specifier: 'auxTriage', kanban_decomposer: 'auxDecompose',
  profile_describer: 'auxDescriber', curator: 'auxCurator',
};

export function createModelTab(env) {
  const { ctx, t, data, name } = env;
  const { kit } = ctx;
  const h = kit.h;
  const el = h('div', { class: 'hs-ag-view hs-ag-model' }, kit.skeleton({ kind: 'group', count: 2 }));
  const state = { options: null, optionsError: null, optionsSkipped: false, aux: null, auxError: null, moa: null, moaError: null, saving: false, loaded: false };

  const canList = () => logic.tierAllows(ctx.readOnly, ctx.readOnlyTier, 'B2');

  function currentModel() {
    const row = env.rowOf(name) || {};
    const describe = data.peek(name, 'describe');
    return {
      model: row.model || describe?.model?.default || state.options?.model || '',
      provider: row.provider || describe?.model?.provider || state.options?.provider || '',
    };
  }

  function mainGroup() {
    const cur = currentModel();
    const grouped = state.options ? logic.modelGroups(state.options, cur) : null;
    const providerLabel = cur.provider ? logic.providerName(cur.provider, grouped?.groups || []) : '';
    // rev-ux-9: the friendly name the composer shows; the raw id is its tooltip.
    const friendly = ctx.fmt.modelName?.(cur.model) || cur.model;
    const modelText = cur.model ? h('span', { title: cur.model, text: friendly }) : h('span', { class: 'is-warn-text', text: t('noModel') });
    let footer = t('modelFooter');
    let block = null;
    let picker = null;
    if (state.optionsSkipped) {
      block = kit.readOnlyState({ tier: 'B2', what: 'outbound' });
      footer = t('modelReadOnlyFooter');
    } else if (state.optionsError) {
      block = kit.errorState({ error: state.optionsError, onRetry: () => { void loadOptions({ force: true }).then(render); } });
    } else if (grouped) {
      const items = logic.modelMenuItems(grouped.groups, {
        notReadyLabel: (label) => t('providerNotReady', { provider: label }),
        modelName: env.flags?.agentCard === true ? ctx.fmt.modelName : null,
      });
      const known = items.some((item) => item.id === grouped.current);
      const popup = kit.popup({
        label: cur.model || t('pickModel'),
        items,
        value: known ? grouped.current : undefined,
        ariaLabel: t('changeModelAria', { name }),
        onChange: (key) => { void change(key, popup, known ? grouped.current : undefined); },
      });
      popup.el.classList.add('hs-ag-model-popup');
      kit.disableForReadOnly(popup);
      if (state.saving) popup.setDisabled(true, t('saving'));
      picker = h('span', { class: 'hs-ag-model-pick' }, state.saving ? kit.spinner({ size: 12, label: t('saving') }) : null, popup.el);
    } else {
      picker = h('span', { class: 'hs-ag-model-pick' }, kit.spinner({ size: 12, label: t('loadingModels') }), h('span', { class: 'hs-ag-muted', text: friendly || '', title: cur.model || undefined }));
    }
    const rows = [
      picker
        ? kit.row({ id: 'model-current', leading: 'cpu', title: t('fieldModel'), accessory: picker })
        : kit.row({ id: 'model-current', kv: true, leading: 'cpu', title: t('fieldModel'), meta: modelText }),
      kit.row({ id: 'model-provider', kv: true, leading: 'server', title: t('fieldProvider'), meta: providerLabel || h('span', { class: 'hs-ag-muted', text: '—' }) }),
    ];
    if (block) rows.push(h('div', { class: 'hs-ag-row-block hs-ag-inline-state' }, block));
    const group = kit.insetGroup({ title: t('mainModelTitle'), rows, footer });
    return group.el;
  }

  function auxValue(row, rowsByTask) {
    if (row.mode === 'auto') return t('auxAuto');
    if (row.mode === 'main') return t('auxMain');
    if (row.mode === 'inherit') {
      const from = rowsByTask.get(row.inheritFrom);
      return t('auxInherit', { task: from ? auxLabel(from) : row.inheritFrom });
    }
    const provider = row.provider ? logic.providerName(row.provider) : '';
    if (row.model && provider) return t('modelOnProvider', { model: row.model, provider });
    if (row.model) return row.model;
    if (row.provider === 'custom' && row.baseUrl) return t('auxCustomEndpoint');
    return provider || t('auxAuto');
  }

  function auxLabel(row) {
    if (row.label) return row.label;
    const key = AUX_KEYS[row.task];
    return key ? t(key) : row.task.replace(/[_-]+/g, ' ');
  }

  function helpersGroup() {
    if (state.auxError) return kit.insetGroup({ title: t('helpersTitle'), rows: [h('div', { class: 'hs-ag-row-block' }, kit.errorState({ error: state.auxError, onRetry: () => { void load({ force: true }); } }))] }).el;
    const rows = logic.helperRows(state.aux);
    const byTask = new Map(rows.map((row) => [row.task, row]));
    const list = rows.map((row) => kit.row({
      id: `aux-${row.task}`, kv: true, title: auxLabel(row),
      subtitle: row.plugin ? t('auxPlugin', { plugin: row.plugin }) : '',
      meta: h('span', { class: row.mode === 'pinned' ? 'hs-ag-strong-meta' : 'hs-ag-muted', text: auxValue(row, byTask) }),
    }));
    if (!list.length) list.push(kit.row({ title: t('auxNone') }));
    return kit.insetGroup({ title: t('helpersTitle'), rows: list, footer: t('helpersFooter') }).el;
  }

  function moaGroup() {
    if (state.moaError) return kit.insetGroup({ title: t('moaTitle'), rows: [h('div', { class: 'hs-ag-row-block' }, kit.errorState({ error: state.moaError, onRetry: () => { void load({ force: true }); } }))] }).el;
    const sum = logic.moaSummary(state.moa);
    const rows = [];
    if (!sum) rows.push(kit.row({ title: t('moaUnknown') }));
    else {
      rows.push(kit.row({ id: 'moa-state', kv: true, title: t('moaSetUp'), meta: sum.configured ? t('moaCustom') : t('moaDefaults') }));
      if (sum.presets.length) rows.push(kit.row({ id: 'moa-presets', kv: true, title: t('moaPresets'), meta: ctx.fmt.list(sum.presets) }));
      rows.push(kit.row({ id: 'moa-refs', kv: true, title: t('moaAsks'), meta: sum.references.length ? ctx.fmt.list(sum.references.map((ref) => ref.model)) : h('span', { class: 'hs-ag-muted', text: t('moaNoRefs') }) }));
      rows.push(kit.row({ id: 'moa-agg', kv: true, title: t('moaCombines'), meta: sum.aggregator ? sum.aggregator.model : h('span', { class: 'hs-ag-muted', text: '—' }) }));
    }
    return kit.insetGroup({ title: t('moaTitle'), rows, footer: t('moaFooter') }).el;
  }

  function render() {
    if (!state.loaded) return;
    el.replaceChildren(mainGroup(), helpersGroup(), moaGroup());
  }

  async function loadOptions({ force = false } = {}) {
    if (!canList()) { state.optionsSkipped = true; state.options = null; return; }
    state.optionsSkipped = false;
    try {
      state.options = await data.get(name, 'options', { force });
      state.optionsError = null;
    } catch (error) {
      if (isAbort(error)) return;
      if (error?.kind === 'readonly') { state.optionsSkipped = true; return; }
      state.optionsError = error;
    }
  }

  async function load({ force = false } = {}) {
    const row = env.rowOf(name);
    if (row && row.status === 'starting' && !row.served) {
      el.replaceChildren(kit.emptyState({ icon: 'agents', title: t('startingTitle', { name }), message: t('startingMessage') }));
      return;
    }
    const [aux, moa] = await Promise.allSettled([
      data.get(name, 'aux', { force }),
      data.get(name, 'moa', { force }),
      loadOptions({ force }),
      data.get(name, 'describe').catch(() => null),
    ]);
    if (aux.status === 'fulfilled') { state.aux = aux.value; state.auxError = null; } else if (!isAbort(aux.reason)) state.auxError = aux.reason;
    if (moa.status === 'fulfilled') { state.moa = moa.value; state.moaError = null; } else if (!isAbort(moa.reason)) state.moaError = moa.reason;
    state.loaded = true;
    render();
  }

  async function send(params) {
    return ctx.api.rpc('profiles.configure', { name, ...params });
  }

  async function change(key, popup, previous) {
    if (ctx.readOnly || state.saving) return;
    const { provider, model } = logic.parseModelKey(key);
    if (!model) return;
    state.saving = true;
    render();
    let outcome = null;
    try {
      let answer = await send({ model, provider });
      outcome = logic.modelSaveOutcome(answer);
      if (outcome.status === 'confirm') {
        const ok = await kit.confirm({
          title: t('confirmModelTitle', { model }),
          message: outcome.message || t('confirmModelMessage'),
          confirmLabel: t('confirmModelUse'),
          tone: 'consequential',
        });
        if (!ok) { outcome = { status: 'cancelled' }; return; }
        answer = await send({ model, provider, confirm_expensive_model: true });
        outcome = logic.modelSaveOutcome(answer);
      }
      if (outcome.status === 'saved') {
        ctx.toast({ kind: 'success', title: t('modelSaved', { name, model }), detail: t('appliesNewChats') });
        data.invalidate(name, 'describe', 'options', 'aux');
        // The chat's model picker follows (chat core listens; it re-syncs only when this is the chat's agent).
        try { globalThis.dispatchEvent?.(new CustomEvent('hs:models-changed', { detail: { profile: name, source: 'agents' } })); } catch { /* no window */ }
        await env.refreshRoster?.();
      } else if (outcome.status === 'refused') {
        ctx.toast({ kind: 'error', title: t('modelNotSaved'), detail: outcome.message || t('modelNotSavedDetail') });
      }
    } catch (error) {
      outcome = { status: 'error' };
      if (!isAbort(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
    } finally {
      state.saving = false;
      if (outcome?.status !== 'saved') popup?.set(previous);
      if (outcome?.status === 'saved') await loadOptions({ force: true });
      render();
    }
  }

  return {
    el,
    load,
    rowChanged() { render(); },
    debug() {
      return {
        loaded: state.loaded,
        model: currentModel(),
        optionsSkipped: state.optionsSkipped,
        providers: state.options ? logic.modelGroups(state.options).groups.map((group) => group.slug) : [],
        helpers: logic.helperRows(state.aux).length,
        saving: state.saving,
        errors: [state.optionsError && 'options', state.auxError && 'aux', state.moaError && 'moa'].filter(Boolean),
      };
    },
    /** Harness/test hook: pick a model as if chosen in the pop-up. */
    pick: (provider, model) => change(logic.modelKey(provider, model), null, undefined),
    skipped: () => state.optionsSkipped,
  };
}
