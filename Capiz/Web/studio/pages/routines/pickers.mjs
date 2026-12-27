// Capiz › Routines: shared editor controls — the agent pop-up and the "Send results to" picker
// (DESIGN §6.7). Inbox is the default for new routines (product decision); "This Mac only" (local) stands
// alone; chat apps without a home channel say so; script-only routines can't use the Inbox.

import { isAbort } from '../../api.mjs';
import { deliverTokens, deliverValue } from './store.mjs';
import { deliverLabel } from './words.mjs';

/** The agent pop-up. createAgentPicker({ ctx, t, value, locked, onChange }) → { el, field, value, setDisabled }. */
export function createAgentPicker({ ctx, t, value, locked = false, onChange }) {
  const { kit } = ctx;
  const names = ctx.api.profiles();
  const list = names.includes(value) ? names : [value, ...names].filter(Boolean);
  const control = kit.popup({ label: t('fieldAgent'), items: list.map((name) => ({ id: name, title: name })), value, icon: 'person', onChange: (id) => onChange?.(id) });
  if (locked) control.setDisabled(true, t('fieldAgentLocked'));
  const field = kit.field({ label: t('fieldAgent'), help: locked ? t('fieldAgentLocked') : t('fieldAgentHelp'), control });
  field.el.classList.add('hs-rt-field-agent');
  return { el: field.el, field, get value() { return control.value; }, control };
}

/**
 * "Send results to". createDeliveryPicker({ ctx, t, profile, tokens, noAgent, loadTargets(profile) → Promise<targets> })
 * → { el, field, tokens(), value(), setProfile(name), setError(text) }.
 */
export function createDeliveryPicker({ ctx, t, profile, tokens = ['inbox'], noAgent = false, loadTargets }) {
  const { kit } = ctx;
  const h = kit.h;
  let selected = new Set(deliverTokens(tokens));
  let current = profile;
  let targets = [];
  let state = 'loading';
  let generation = 0;
  const chips = h('div', { class: 'hs-rt-targets', role: 'group', aria: { label: t('fieldDeliver') } });
  const note = h('p', { class: 'hs-rt-targets-note' });
  const wrap = h('div', { class: 'hs-rt-targets-wrap' }, chips, note);
  const field = kit.field({ label: t('fieldDeliver'), help: t('deliverHelp'), control: wrap });

  function options() {
    const list = [{ id: 'inbox' }, { id: 'local' }];
    for (const target of targets) {
      if (!target?.id || target.id === 'local') continue;
      list.push({ id: String(target.id), name: target.name, noHome: target.home_target_set === false });
    }
    for (const token of selected) if (!list.some((item) => item.id === token)) list.push({ id: token });
    return list;
  }

  function toggle(id) {
    if (id === 'local') selected = new Set(['local']);
    else {
      selected.delete('local');
      if (selected.has(id)) selected.delete(id); else selected.add(id);
      if (!selected.size) selected.add('local');
    }
    paint();
  }

  function paint() {
    const nodes = [];
    for (const item of options()) {
      const on = selected.has(item.id);
      const label = item.noHome ? t('deliverNoHome', { name: item.name || deliverLabel(item.id, { t, targets }) }) : deliverLabel(item.id, { t, targets });
      const glyph = item.id === 'inbox' ? 'inbox' : item.id === 'local' ? 'disk' : item.id.startsWith('bot-chat:') ? 'agents' : 'message';
      const button = h('button', {
        class: ['hs-rt-target', on && 'is-on', item.noHome && 'is-warn'],
        dataset: { token: item.id },
        aria: { pressed: String(on) },
        on: { click: () => toggle(item.id) },
      }, h('span', { class: 'hs-rt-target-check', attrs: { 'aria-hidden': 'true' } }, on ? kit.icon('check', { size: 11 }) : null),
      kit.icon(item.noHome ? 'warning' : glyph, { size: 13 }), h('span', { text: label }));
      if (item.noHome) button.title = t('deliverNoHomeTip', { name: item.name || item.id });
      if (item.id === 'local') button.title = t('deliverLocalTip');
      if (item.id === 'inbox' && noAgent && !on) {
        button.disabled = true;
        button.title = t('deliverInboxScript');
        button.setAttribute('aria-description', t('deliverInboxScript'));
      }
      nodes.push(button);
    }
    chips.replaceChildren(...nodes);
    note.hidden = state === 'ready';
    note.textContent = state === 'loading' ? t('deliverTargetsLoading') : state === 'failed' ? t('deliverTargetsFailed') : '';
  }

  async function load() {
    const mine = ++generation;
    state = 'loading';
    paint();
    try {
      const list = await loadTargets(current);
      if (mine !== generation) return;
      targets = Array.isArray(list) ? list : [];
      state = 'ready';
    } catch (error) {
      if (mine !== generation || isAbort(error)) return;
      targets = [];
      state = 'failed';
    }
    paint();
  }

  paint();
  void load();
  return {
    el: field.el,
    field,
    tokens: () => [...selected],
    value: () => deliverValue([...selected]),
    setProfile(name) {
      if (name === current) return;
      current = name;
      // Bot chats and chat apps belong to the agent: keep only Inbox / This Mac when the agent changes.
      selected = new Set([...selected].filter((token) => token === 'inbox' || token === 'local'));
      if (!selected.size) selected.add('inbox');
      void load();
    },
    setError(text) { field.setError(text || null); },
    get state() { return state; },
  };
}
