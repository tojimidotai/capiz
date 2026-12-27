// Capiz › Code: the drawing of a form that the agent sent. form.mjs reads it and checks the answers (omp has no second try);
// here are only Capiz's own fields. Nothing of the agent's HTML is put into the page.

import { parseForm, startValues, checkForm } from './form.mjs';

/** A list up to this length is shown as tiles, a longer one opens as a menu. */
const TILES = 5;

/**
 * formBody(ctx, ask, { titleId, title, seen, choice, onFields, note, send }) → { el, title, use() } or null (it can't be shown).
 *   title: the title of the card so far, '' when it says nothing; seen(text) and choice(option, input) come from asks-cards.mjs.
 *   use() checks everything and sends, or marks what is not right yet.
 */
export function formBody(ctx, ask, { title, seen, choice, onFields, note, send }) {
  const { h, t, kit, fmt } = ctx;
  const form = parseForm(ask.html);
  if (!form || !form.fields.length) return null;
  const values = startValues(form);
  const drawn = new Map();                       // field id → { setError, focus }
  const blocks = [...form.blocks];
  let heading = title;
  if (blocks[0]?.kind === 'head' && (!title || blocks[0].text === title)) heading = blocks.shift().text;

  const needed = (field) => (field.required ? h('small', { class: 'hs-code-ask-needed', text: t('asksFormNeeded') }) : null);
  const clear = (field) => { drawn.get(field.id).setError(''); note(''); };

  function textField(field) {
    const number = field.kind === 'number';
    const type = number || ['text', 'tel', 'search', 'email', 'url'].includes(field.type) ? 'text' : field.type;
    const input = kit.textInput({ value: field.start, placeholder: kit.cleanText(field.hint, 160), multiline: field.kind === 'long', rows: 3, type, onInput: (value) => { values[field.id] = value; clear(field); } });
    const mode = number ? 'decimal' : { email: 'email', url: 'url', tel: 'tel' }[field.type];
    if (mode) input.el.setAttribute('inputmode', mode);
    if (type === 'password') input.el.setAttribute('autocomplete', 'new-password');
    if (field.required) input.el.setAttribute('aria-required', 'true');
    input.el.classList.add(field.kind === 'long' ? 'hs-code-ask-wideinput' : 'hs-code-ask-shortinput');
    const range = number && Number.isFinite(field.min) && Number.isFinite(field.max);
    const line = kit.field({ label: field.label || field.question, help: range ? t('asksFormRange', { min: fmt.num(field.min), max: fmt.num(field.max) }) : type === 'password' ? t('asksSecret') : '', control: input });
    line.el.querySelector('label')?.append(needed(field) || '');
    onFields([input.el]);
    drawn.set(field.id, { setError: line.setError, focus: () => input.focus() });
    return line.el;
  }

  function menuField(field) {
    const pick = values[field.id].picks[0];
    const menu = kit.popup({
      label: t('asksFormChoose'), ariaLabel: field.label || field.question, value: pick === undefined ? null : String(pick), countsAsFilter: false,
      items: field.options.map((option, i) => ({ id: String(i), title: kit.cleanText(option.label, 120) || t('asksFormEmptyOption'), enabled: !option.disabled })),
      onChange: (id) => { values[field.id] = { picks: [Number(id)], other: null }; clear(field); },
    });
    const line = kit.field({ label: field.label || field.question, control: menu });
    line.el.querySelector('label')?.append(needed(field) || '');
    onFields([menu.el]);
    drawn.set(field.id, { setError: line.setError, focus: () => menu.el.focus() });
    return line.el;
  }

  function tick(field) {
    const [option] = field.options;
    const box = kit.checkbox({ label: '', checked: values[field.id].picks.length > 0, disabled: option.disabled, onChange: (on) => { values[field.id] = { picks: on ? [0] : [], other: null }; clear(field); } });
    const { input } = box;
    box.el.querySelector('.hs-k-check-label').append(...[...seen(option.label), needed(field)].filter(Boolean));
    const line = kit.field({ label: field.label === option.label ? '' : field.label, control: box });
    // The label of the box is its name; a question above it is said as well.
    if (field.label && field.label !== option.label) input.setAttribute('aria-label', `${field.label} ${option.label}`);
    if (!option.disabled) onFields([input]);
    drawn.set(field.id, { setError: line.setError, focus: () => input.focus() });
    return line.el;
  }

  /** A card with two answers. Without one it is skipped, as at the start. */
  function card(field) {
    const id = `${ask.id}-${field.id}`;
    const inputs = [true, false].map((value) => h('input', { type: 'radio', attrs: { name: id }, on: { change: () => { values[field.id] = value; skip.el.hidden = false; clear(field); } } }));
    const skip = kit.button({ label: t('asksFormSkip'), kind: 'plain', size: 'small', onClick: () => {
      values[field.id] = null;
      for (const input of inputs) input.checked = false;
      inputs[0].focus();
      skip.el.hidden = true;
      clear(field);
    } });
    skip.el.hidden = true;
    onFields([...inputs, skip.el]);
    drawn.set(field.id, { setError: () => {}, focus: () => inputs[0].focus() });
    return h('div', { class: 'hs-k-field', role: 'radiogroup', aria: { labelledby: `${id}-label` } },
      h('span', { class: 'hs-k-field-label', id: `${id}-label` }, ...seen(field.label, false)), ...field.blocks.map((block) => drawBlock[block.kind]?.(block)),
      h('div', { class: 'hs-code-ask-options is-tight' }, choice({ label: field.yes }, inputs[0]), choice({ label: field.no }, inputs[1])), skip.el);
  }

  function group(field) {
    const many = field.kind === 'many';
    const id = `${ask.id}-${field.id}`;
    const value = values[field.id];
    const usable = [];
    const inputs = field.options.map((option, i) => {
      const input = h('input', { type: many ? 'checkbox' : 'radio', attrs: { name: id }, on: { change: () => {
        value.picks = many ? inputs.flatMap((entry, k) => (entry.checked ? [k] : [])) : [i];
        if (!many) { value.other = null; extra(); }
        clear(field);
      } } });
      input.checked = value.picks.includes(i);
      input.disabled = option.disabled;
      if (!option.disabled) usable.push(input);
      return input;
    });
    const tiles = field.options.map((option, i) => choice({ label: option.label }, inputs[i]));
    let free = null;
    let otherInput = null;
    const extra = () => { if (free) free.el.hidden = !otherInput.checked; };
    if (field.other) {
      free = kit.textInput({ onInput: (text) => { value.other = text; clear(field); } });
      free.el.setAttribute('aria-label', t('asksFormOtherLabel', { label: field.label || field.question }));
      free.el.classList.add('hs-code-ask-shortinput');
      otherInput = h('input', { type: many ? 'checkbox' : 'radio', attrs: { name: id }, on: {
        change: () => { value.other = otherInput.checked ? free.value : null; if (!many) value.picks = []; extra(); clear(field); },
        // Only a real click goes on into the field: the arrow keys have to be able to pass by.
        click: (event) => { if (event.detail && otherInput.checked) setTimeout(() => free.focus(), 0); },
      } });
      usable.push(otherInput, free.el);
      tiles.push(choice({ label: t('asksFormOther') }, otherInput));
      extra();
    }
    const error = h('p', { class: 'hs-k-field-error', id: `${id}-error`, role: 'alert', hidden: true });
    const label = field.label || field.question;
    onFields(usable);
    drawn.set(field.id, {
      setError: (text) => { error.replaceChildren(...(text ? [kit.icon('error', { size: 12 }), h('span', { text })] : [])); error.hidden = !text; },
      focus: () => (otherInput?.checked && !free.value.trim() ? free.el : usable[0])?.focus(),
    });
    return h('div', { class: 'hs-k-field', role: many ? 'group' : 'radiogroup', aria: { labelledby: `${id}-label`, describedby: `${id}-error`, required: !many && field.required ? 'true' : null } },
      h('span', { class: 'hs-k-field-label', id: `${id}-label` }, ...seen(label), needed(field)),
      h('div', { class: ['hs-code-ask-options', field.options.every((option) => option.label.length < 28) && 'is-tight', many && 'is-many'] }, ...tiles), free?.el, error);
  }

  const drawField = (field) => (field.kind === 'tick' ? tick(field) : field.kind === 'card' ? card(field)
    : !field.options ? textField(field)
      : field.list && field.kind === 'one' && (field.options.length > TILES || field.options.some((option) => !option.label)) ? menuField(field) : group(field));

  const drawBlock = {
    head: (block) => h('h3', { class: 'hs-code-ask-head' }, ...seen(block.text)),
    text: (block) => h('p', { class: 'hs-code-ask-text' }, ...seen(block.text, false)),
    code: (block) => ctx.parts.plain(block.text),
    list: (block) => h(block.ordered ? 'ol' : 'ul', { class: ['hs-code-ask-list', block.ordered && 'is-ordered'] }, ...block.items.map((item) => h('li', null, ...seen(item, false)))),
    picture: (block) => h('p', { class: 'hs-code-ask-small', text: t('asksFormPicture', { text: block.text }) }),
    table: (block) => h('div', { class: 'hs-code-ask-table', role: 'region', tabIndex: 0, aria: { label: t('asksFormTable') } }, h('table', null, ...block.rows.map((row, i) => h('tr', null, ...row.map((cell) => h(i < block.heads ? 'th' : 'td', null, ...seen(cell, false))))))),
    field: (block) => drawField(block.field),
  };

  const el = h('div', { class: 'hs-code-ask-form' }, ...[...blocks.map((block) => drawBlock[block.kind]?.(block)),
    form.fields.some((field) => field.kind === 'card') ? h('p', { class: 'hs-code-ask-small', text: t('asksFormSkipped') }) : null].filter(Boolean));
  return {
    el,
    title: heading,
    use() {
      const { data, errors } = checkForm(form, values);
      if (data) { send(data); return; }
      const wrong = form.fields.filter((field) => errors[field.id]);
      for (const field of form.fields) {
        const error = errors[field.id];
        drawn.get(field.id).setError(error ? t(`asksFix_${error.why}`, { limit: error.limit === undefined ? '' : fmt.num(error.limit) }) : '');
      }
      note(t('asksFormFix', { count: wrong.length }), true);
      drawn.get(wrong[0].id).focus();
    },
  };
}
