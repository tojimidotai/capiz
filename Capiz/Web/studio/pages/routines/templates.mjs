// Capiz › Routines: templates (Hermes calls them blueprints; DESIGN §6.7 "Template step"). GET
// /api/cron/blueprints?profile= → a grid of template cards with a category filter and search; picking one shows its
// typed fields (time, weekdays preset, choice, text), the agent and "Send results to", and "Edit as a normal routine"
// (the template's prefill). Creating sends POST /api/cron/blueprints/instantiate?profile=<agent> (always with the
// agent, routines-agents K5) — the editor owns that call; this module builds the views and reads the values.

import { describeSchedule } from './schedule.mjs';
import { createAgentPicker, createDeliveryPicker } from './pickers.mjs';

const CATEGORY_KEYS = { daily: 'categoryDaily', weekly: 'categoryWeekly', email: 'categoryEmail', general: 'categoryGeneral' };
const CATEGORY_GLYPHS = { daily: 'clock', weekly: 'calendar', email: 'message', general: 'spark' };
const PRESET_KEYS = { everyday: 'presetEveryday', weekdays: 'presetWeekdays', weekends: 'presetWeekends' };

const cap = (value) => {
  const text = String(value ?? '');
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
};

/** A category's label ("daily" → "Daily"; unknown ones capitalised). */
export function categoryLabel(category, t) {
  const key = CATEGORY_KEYS[String(category || '').toLowerCase()];
  return key ? t(key) : cap(category || t('categoryGeneral'));
}

/** The template's schedule in Capiz's words (from its prefill), else Hermes' own words, capitalised. */
export function templateScheduleText(bp, { t, locale } = {}) {
  const schedule = bp?.prefill?.schedule;
  if (schedule) {
    const words = describeSchedule({ kind: 'cron', expr: schedule }, { t, locale });
    if (!words.mono) return words.text;
  }
  return cap(bp?.scheduleHuman || '');
}

/** Template entries as the page uses them (a deliver field is handled by Capiz's own picker). */
export function normaliseBlueprints(payload) {
  const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.blueprints) ? payload.blueprints : []);
  return list.filter((bp) => bp && bp.key).map((bp) => ({
    key: String(bp.key),
    title: String(bp.title || bp.key),
    description: String(bp.description || ''),
    category: String(bp.category || 'general').toLowerCase(),
    tags: Array.isArray(bp.tags) ? bp.tags.map(String) : [],
    fields: (Array.isArray(bp.fields) ? bp.fields : []).filter((field) => field && field.name),
    source: bp.source === 'plugin' ? 'plugin' : 'builtin',
    plugin: bp.plugin ? String(bp.plugin) : '',
    scheduleHuman: String(bp.scheduleHuman || ''),
    prefill: bp.prefill && typeof bp.prefill === 'object' ? bp.prefill : null,
  }));
}

/** True when a template matches the category and search words. */
export function templateMatches(bp, { category = 'all', query = '' } = {}) {
  if (category !== 'all' && bp.category !== category) return false;
  const words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [bp.title, bp.description, bp.category, bp.plugin, ...bp.tags].join('\n').toLowerCase();
  return words.every((word) => hay.includes(word));
}

/** The template grid. createTemplatePicker({ ctx, t, blueprints, onPick }) → { el, focus() }. */
export function createTemplatePicker({ ctx, t, blueprints, onPick }) {
  const { kit } = ctx;
  const h = kit.h;
  const list = Array.isArray(blueprints) ? blueprints : [];
  const categories = ['all', ...new Set(list.map((bp) => bp.category))];
  let category = 'all';
  let query = '';
  const seg = kit.segmented({
    items: categories.map((id) => ({ id, title: id === 'all' ? t('categoryAll') : categoryLabel(id, t) })),
    value: 'all',
    role: 'radiogroup',
    ariaLabel: t('startTemplate'),
    onChange: (id) => { category = id; paint(); },
  });
  const search = kit.searchField({ placeholder: t('templatesSearch'), onInput: (text) => { query = text; paint(); } });
  const count = h('span', { class: 'hs-rt-tpl-count' });
  const bar = h('div', { class: 'hs-rt-tpl-bar' }, seg.el, search.el);
  const gridSlot = h('div', { class: 'hs-rt-tpl-grid' });
  const el = h('div', { class: 'hs-rt-tpl' }, bar, gridSlot, count);

  function cardFor(bp) {
    const media = kit.monogram(bp.title, { size: 32, glyph: bp.source === 'plugin' ? 'puzzle' : (CATEGORY_GLYPHS[bp.category] || 'spark') });
    const handle = kit.card({
      id: bp.key,
      media,
      title: bp.title,
      byline: templateScheduleText(bp, { t }) || categoryLabel(bp.category, t),
      badges: [kit.badge({ text: categoryLabel(bp.category, t) })],
      body: bp.description || '',
      footer: bp.plugin ? t('templateFromPlugin', { plugin: bp.plugin }) : t('templateBuiltIn'),
      onOpen: () => onPick?.(bp),
    });
    handle.el.classList.add('hs-rt-tpl-card');
    return handle;
  }

  function paint() {
    const shown = list.filter((bp) => templateMatches(bp, { category, query }));
    if (!shown.length) {
      gridSlot.replaceChildren(kit.emptyState({ icon: 'search', title: t('templatesEmpty'), message: t('templatesEmptyMessage') }));
    } else {
      const grid = kit.cardGrid({ minWidth: 200, items: shown, renderItem: cardFor, pageSize: 60 });
      gridSlot.replaceChildren(grid.el);
    }
    count.textContent = t('templateCount', { count: shown.length });
  }

  paint();
  return { el, focus() { search.focus(); } };
}

/**
 * One template's form. createTemplateForm({ ctx, t, bp, profile, loadTargets, onBack, onEditNormal, onAgent })
 * → { el, values(), agent(), deliver(), setFieldError(name, text), clearErrors(), fieldNames }.
 */
export function createTemplateForm({ ctx, t, bp, profile, loadTargets, onBack, onEditNormal, onAgent }) {
  const { kit } = ctx;
  const h = kit.h;
  const readers = new Map();
  const fields = new Map();
  const back = kit.button({ label: t('templateBack'), kind: 'plain', icon: 'chevron-left', size: 'small', onClick: () => onBack?.() });
  const head = h('div', { class: 'hs-rt-tpl-head' },
    kit.monogram(bp.title, { size: 36, glyph: bp.source === 'plugin' ? 'puzzle' : (CATEGORY_GLYPHS[bp.category] || 'spark') }),
    h('div', { class: 'hs-rt-tpl-head-text' }, h('strong', { text: bp.title }), h('p', { text: bp.description }),
      h('span', { class: 'hs-rt-tpl-meta', text: [categoryLabel(bp.category, t), templateScheduleText(bp, { t }), bp.plugin ? t('templateFromPlugin', { plugin: bp.plugin }) : ''].filter(Boolean).join(' · ') })));
  const form = h('div', { class: 'hs-k-form hs-rt-form' });

  for (const def of bp.fields) {
    if (def.name === 'deliver') continue;
    const label = def.optional ? t('templateOptional', { label: def.label || def.name }) : (def.label || def.name);
    const initial = def.default === null || def.default === undefined ? '' : String(def.default);
    let control;
    let read;
    if (def.type === 'time') {
      control = kit.textInput({ value: initial, type: 'time' });
      control.el.classList.add('hs-rt-time');
      read = () => control.value;
    } else if (def.type === 'weekdays') {
      const options = (def.options && def.options.length ? def.options : ['everyday', 'weekdays', 'weekends']).map(String);
      control = kit.segmented({ items: options.map((id) => ({ id, title: PRESET_KEYS[id] ? t(PRESET_KEYS[id]) : cap(id) })), value: initial || options[0], role: 'radiogroup', ariaLabel: label });
      read = () => control.value;
    } else if (def.type === 'enum' && Array.isArray(def.options) && def.options.length) {
      const options = def.options.map(String);
      control = kit.popup({ label, items: options.map((id) => ({ id, title: cap(id) })), value: options.includes(initial) ? initial : options[0] });
      read = () => control.value ?? '';
    } else {
      control = kit.textInput({ value: initial, placeholder: def.optional ? '' : '' });
      read = () => control.value;
    }
    // A time field's help is about typing HH:MM; the time picker already takes care of that.
    const field = kit.field({ label, help: def.type === 'time' ? '' : (def.help || ''), control });
    field.el.dataset.field = def.name;
    form.append(field.el);
    readers.set(def.name, { read, def });
    fields.set(def.name, field);
  }

  const agent = createAgentPicker({ ctx, t, value: profile, onChange: (name) => { delivery.setProfile(name); onAgent?.(name); } });
  const delivery = createDeliveryPicker({ ctx, t, profile, tokens: ['inbox'], loadTargets });
  form.append(agent.el, delivery.el);

  const editNormal = kit.button({ label: t('templateEditNormal'), kind: 'plain', icon: 'edit', size: 'small', onClick: () => onEditNormal?.(bp, { agent: agent.value, deliver: delivery.tokens() }) });
  if (!bp.prefill) editNormal.setDisabled(true, t('templateNoPrefill'));
  const foot = h('div', { class: 'hs-rt-tpl-foot' }, editNormal.el);
  const el = h('div', { class: 'hs-rt-tpl-form' }, h('div', { class: 'hs-rt-tpl-back' }, back.el), head, form, foot);

  return {
    el,
    fieldNames: [...readers.keys()],
    values() {
      const out = {};
      for (const [name, { read, def }] of readers) {
        const value = String(read() ?? '').trim();
        if (!value && def.optional) continue;
        out[name] = value;
      }
      out.deliver = delivery.value();
      return out;
    },
    agent: () => agent.value,
    deliverTokens: () => delivery.tokens(),
    setFieldError(name, text) {
      if (name === 'deliver') { delivery.setError(text); return true; }
      const field = fields.get(name);
      if (!field) return false;
      field.setError(text);
      field.el.scrollIntoView?.({ block: 'nearest' });
      return true;
    },
    clearErrors() { for (const field of fields.values()) field.setError(null); delivery.setError(null); },
  };
}
