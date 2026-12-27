// Capiz › Code: reads a form that the agent wrote (an ask of kind 'form') and checks the answers. The view builds Capiz's own
// controls from the result; nothing of the agent's HTML is ever put into the page, no picture is loaded, no script runs.
//
//   const form = parseForm(ask.html);              // null: it can't be shown, so the card offers only "Cancel"
//   const values = startValues(form);              // what the agent preselected; the view changes this object
//   const { data, errors } = checkForm(form, values);
//   if (data) act.answer({ session, ask: ask.id, data });     // else errors: { [field.id]: { why, limit? } }
//
// form.blocks, in the order of the form (every text is plain text and may hold line breaks):
//   { kind: 'head' | 'text' | 'code', text } · { kind: 'list', items: [text], ordered } · { kind: 'picture', text } (its description)
//   { kind: 'table', rows: [[text]], heads } (the first `heads` rows are headings) · { kind: 'field', field }
// field (also in form.fields): { id, kind, name, label, question, required, … }. `label` is the text for the control, '' if there is
//   none; `question` is never empty (for VoiceOver).
//   'text' | 'long' | 'number'   type (text, email, url, tel, password, date, …, range), hint, start, min, max, minLength, maxLength
//   'one' | 'many' | 'tick'      options [{ label, disabled }], list (true: it was a <select>), other (offer a free field "Other").
//                                'one' = radio buttons or a list, 'many' = check boxes, 'tick' = a single check box
//   'card'                       yes, no (the texts of its two answers), blocks (what stands on it below its label, as in form.blocks):
//                                a question of omp's <booldeck>
// values[field.id]: a string for text, long and number; else { picks: [index of an option, …], other: null | text }
//   (other: null = "Other" is not chosen). For a card: true, false or null (skipped, the start).
// why: required · choose (required, nothing chosen) · other ("Other" without a text that can be sent) · number · min · max · short ·
//   long · email · url · pattern. `limit` is the number that belongs to min, max, short and long.
//
// The rules are those of omp 19.8.14 (its tools/html-form). omp has no second try: a field it does not know or a value of the wrong
// kind ends the whole question, and it does not check required fields or limits at all.

import { stripInvisibles } from '../../../lib/text-safety.mjs';

const MAX_HTML = 8_000_000;
const MAX_FIELDS = 200;                 // Capiz takes as many answers at once (CodeTypes.swift, CodeField.form)
const MAX_NAME = 200;
const MAX_TEXT = 200_000;
/** A longer text before a group is an explanation, not its label. */
const MAX_LABEL = 200;

const SKIP = new Set(['button', 'head', 'iframe', 'link', 'meta', 'noscript', 'script', 'style', 'template', 'title', 'object', 'embed', 'datalist']);
const HEADS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'legend', 'summary']);
const PARTS = new Set(['address', 'article', 'aside', 'blockquote', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'header', 'li', 'main', 'nav', 'p', 'section']);
const TYPES = new Set(['text', 'email', 'url', 'tel', 'search', 'password', 'number', 'range', 'date', 'time', 'month', 'week', 'datetime-local', 'color']);
const NOT_ASKED = new Set(['button', 'file', 'hidden', 'image', 'reset', 'submit']);

// ---------- small helpers over the parsed document (it is never attached to the page) ----------
const attr = (node, name) => node.getAttribute(name);
const has = (node, name) => node.getAttribute(name) !== null;
const isElement = (node) => node.nodeType === 1;
const isText = (node) => node.nodeType === 3;
const nameOf = (node) => (isElement(node) ? node.localName : '');
const typeOf = (node) => (nameOf(node) === 'input' ? (attr(node, 'type') || 'text').trim().toLowerCase() : nameOf(node));
const isControl = (node) => ['input', 'select', 'textarea'].includes(nameOf(node));
const isAsked = (node) => isControl(node) && !NOT_ASKED.has(typeOf(node));
const isPick = (node) => ['radio', 'checkbox'].includes(typeOf(node));
const isCell = (node) => ['td', 'th'].includes(nameOf(node));

/** All elements below `node` that fit, in their order. */
function all(node, fits, found = []) {
  for (const child of node.childNodes) {
    if (!isElement(child)) continue;
    if (fits(child)) found.push(child);
    all(child, fits, found);
  }
  return found;
}
const allNamed = (node, name) => all(node, (child) => nameOf(child) === name);

/** For show: no hidden characters, one space for any run of spaces; line breaks stay (they come from <br> only). */
const tidy = (text) => stripInvisibles(text).replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const flat = (text) => text.replace(/\s+/g, ' ');
const pictureText = (node) => tidy(flat(attr(node, 'alt') ?? attr(node, 'aria-label') ?? allNamed(node, 'title')[0]?.textContent ?? ''));

/** The text of an element without its controls. */
function textOf(node) {
  let text = '';
  const visit = (child) => {
    const name = nameOf(child);
    if (isText(child)) text += flat(child.data);
    else if (!name || SKIP.has(name) || isControl(child)) return;
    else if (name === 'br') text += '\n';
    else if (name === 'img' || name === 'svg') text += pictureText(child);
    else {
      if (PARTS.has(name) || HEADS.has(name)) text += ' ';
      child.childNodes.forEach(visit);
    }
  };
  node.childNodes.forEach(visit);
  return tidy(text);
}

const numberIn = (node, name) => {
  const text = attr(node, name);
  return text === null || !text.trim() || !Number.isFinite(Number(text)) ? undefined : Number(text);
};

// ---------- reading ----------
/** The form as described above, or null. */
export function parseForm(html, { parse = (text) => new DOMParser().parseFromString(text, 'text/html') } = {}) {
  if (typeof html !== 'string' || html.length > MAX_HTML) return null;
  try {
    const form = readForm(parse(html).body);
    return form.fields.length > MAX_FIELDS || form.fields.some((field) => field.name.length > MAX_NAME) ? null : form;
  } catch { return null; }
}

function readForm(root) {
  const blocks = [];
  const fields = [];
  const groups = new Map();             // radio buttons and check boxes with one name are one field
  const names = new Set();
  const labels = new Map();             // id of a control → its <label for>
  let line = '';
  let title = '';                       // the last heading
  let bare = null;                      // a button or box without a label: the words right after it are meant

  const ids = new Set(all(root, isControl).map((node) => attr(node, 'id')).filter(Boolean));
  for (const label of allNamed(root, 'label')) {
    const id = attr(label, 'for');
    if (ids.has(id) && !labels.has(id)) labels.set(id, label);
  }

  function flush(kind = 'text') {
    let text = tidy(line);
    line = '';
    if (bare && text) [bare.label, text] = [text.split('\n', 1)[0], text.split('\n').slice(1).join('\n')];
    bare = null;
    if (!text) return;
    blocks.push({ kind, text });
    if (kind === 'head') title = text;
  }
  const children = (node) => node.childNodes.forEach(walk);

  function walk(node) {
    if (isText(node)) { line += flat(node.data); return; }
    const name = nameOf(node);
    if (!name || SKIP.has(name)) return;
    if (name === 'br') { line += '\n'; return; }
    if (isControl(node)) { control(node, ''); return; }
    if (name === 'label') { labelled(node); return; }
    if (name === 'table') { table(node); return; }
    if (name === 'booldeck') { deck(node); return; }
    if (name === 'img' || name === 'svg') { flush(); const text = pictureText(node); if (text) blocks.push({ kind: 'picture', text }); return; }
    if (name === 'pre') { flush(); const text = node.textContent.replace(/^\n/, '').trimEnd(); if (text) blocks.push({ kind: 'code', text }); return; }
    if ((name === 'ul' || name === 'ol') && !all(node, isAsked).length) {
      flush();
      const items = [...node.childNodes].filter((child) => nameOf(child) === 'li').map(textOf).filter(Boolean);
      if (items.length) blocks.push({ kind: 'list', items, ordered: name === 'ol' });
      return;
    }
    const part = PARTS.has(name) || HEADS.has(name) || name === 'hr' || name === 'ul' || name === 'ol';
    const outer = title;
    if (part) flush();
    children(node);
    if (part) flush(HEADS.has(name) ? 'head' : 'text');
    if (name === 'fieldset') title = outer;
  }

  function labelled(node) {
    const inside = all(node, isControl);
    if (!inside.length && labels.get(attr(node, 'for')) === node) return;       // shown at its control
    if (!inside.length) { children(node); return; }
    flush();
    const text = textOf(node);
    for (const child of inside) control(child, text);
  }
  const ownLabel = (node) => (labels.has(attr(node, 'id')) ? textOf(labels.get(attr(node, 'id'))) : tidy(flat(attr(node, 'aria-label') ?? attr(node, 'title') ?? '')));

  function control(node, text) {
    flush();
    const name = attr(node, 'name');
    // Hidden fields keep their value in omp; what has no name can't be answered.
    if (!name || !isAsked(node)) return;
    const type = typeOf(node);
    const label = text || ownLabel(node);
    const required = has(node, 'required');
    if (isPick(node)) {
      const value = attr(node, 'value');
      const option = { value: value ?? 'on', label: label || tidy(value ?? '') || name, disabled: has(node, 'disabled'), on: has(node, 'checked') };
      if (!label) bare = option;
      const group = groups.get(`${type} ${name}`);
      if (group) { group.options.push(option); group.required ||= required; return; }
      groups.set(`${type} ${name}`, add({ kind: type === 'radio' ? 'one' : 'many', name, label: '', required, list: false, options: [option] }));
      return;
    }
    if (type === 'select') {
      const options = allNamed(node, 'option').map((option) => {
        const words = flat(option.textContent).trim();
        return { value: attr(option, 'value') ?? words, label: tidy(words || attr(option, 'value') || ''), disabled: has(option, 'disabled'), on: has(option, 'selected') };
      });
      const many = has(node, 'multiple');
      // As in a browser: a closed list always shows one of its entries.
      const first = options.find((option) => !option.disabled);
      if (!many && first && !options.some((option) => option.on)) first.on = true;
      add({ kind: many ? 'many' : 'one', name, label, required, list: true, options });
      return;
    }
    const shared = { name, label, required, hint: tidy(flat(attr(node, 'placeholder') ?? '')), minLength: numberIn(node, 'minlength'), maxLength: numberIn(node, 'maxlength') };
    if (type === 'textarea') { add({ kind: 'long', type: 'text', ...shared, start: node.textContent.replace(/^\r?\n/, '') }); return; }
    const range = type === 'range';
    const min = numberIn(node, 'min') ?? (range ? 0 : undefined);
    const max = numberIn(node, 'max') ?? (range ? 100 : undefined);
    add({
      kind: range || type === 'number' ? 'number' : 'text', type: TYPES.has(type) ? type : 'text', ...shared, min, max,
      pattern: attr(node, 'pattern') ?? undefined,
      start: attr(node, 'value') ?? (range ? String((min + max) / 2) : ''),
    });
  }

  /** Two fields with one name share one answer, so the first one is enough (often the second is the agent's own "Other"). */
  function add(field) {
    if (names.has(field.name)) return field;
    names.add(field.name);
    field.id = `f${fields.length + 1}`;
    field.question = title;
    fields.push(field);
    blocks.push({ kind: 'field', field });
    return field;
  }

  /** A table with controls: every row for itself, with the texts of its other cells and of the headings as labels. */
  function table(node) {
    flush();
    const rows = allNamed(node, 'tr').map((row) => all(row, isCell)).filter((row) => row.length);
    const isHead = (row) => row.every((cell) => nameOf(cell) === 'th');
    if (!all(node, isAsked).length) {
      const texts = rows.map((row) => row.map(textOf));
      const end = rows.findIndex((row) => !isHead(row));
      if (texts.flat().some(Boolean)) blocks.push({ kind: 'table', rows: texts, heads: end < 0 ? 0 : end });
      return;
    }
    let heads = [];
    for (const row of rows) {
      const asked = row.map((cell) => all(cell, isAsked));
      if (!asked.flat().length && isHead(row)) { heads = row.map(textOf); continue; }
      const about = row.filter((_, i) => !asked[i].length).map(textOf).filter(Boolean).join(' · ');
      // Several boxes in one row: the row is the question and the columns are the answers. Else the row describes its one box.
      const across = asked.flat().filter(isPick).length > 1;
      if (across || !asked.flat().length) { line += about; flush(); }
      row.forEach((cell, i) => {
        for (const child of asked[i]) {
          const label = allNamed(cell, 'label').find((entry) => all(entry, isControl).includes(child));
          const own = textOf(label ?? cell) || ownLabel(child);
          const pick = isPick(child);
          control(child, pick && across ? own || heads[i] : [about, own || (pick ? '' : heads[i])].filter(Boolean).join(' · '));
        }
      });
    }
  }

  function deck(node) {
    flush();
    for (const card of allNamed(node, 'card')) {
      const from = blocks.length;
      children(card);
      flush();
      const inside = blocks.splice(from).filter((block) => block.kind !== 'field');
      const first = inside.find((block) => block.kind === 'text' || block.kind === 'head') ?? inside.find((block) => block.kind === 'picture');
      const side = (key, fallback) => tidy(flat(attr(card, key) ?? attr(node, key) ?? fallback));
      const name = attr(card, 'name');
      if (name) add({ kind: 'card', name, label: first?.text ?? name, required: false, yes: side('yes', 'Yes'), no: side('no', 'No'), blocks: inside.filter((block) => block !== first) });
    }
  }

  children(root);
  flush();
  finish(blocks, fields);
  return { blocks: blocks.filter((block) => block.kind !== 'used'), fields };
}

/** What is only known at the end: how many options there are, and which text before a field is its label. */
function finish(blocks, fields) {
  for (const field of fields.filter((entry) => entry.options)) {
    if (field.options.length === 1) field.kind = 'tick';
    field.other = !field.list && field.options.length > 1 && !field.options.some((option) => /^\s*other\b/i.test(option.label));
    // Options without values of their own would all be sent as "on". Their label goes as the free answer instead.
    if (field.other) for (const option of field.options) option.shared = field.options.some((entry) => entry !== option && entry.value === option.value);
  }
  blocks.forEach((block, i) => {
    if (block.kind !== 'field') return;
    const { field } = block;
    const before = blocks[i - 1]?.kind === 'text' || blocks[i - 1]?.kind === 'head' ? blocks[i - 1] : null;
    const own = field.kind === 'tick' ? field.options[0].label : '';
    field.question = (field.label || (before?.text ?? '') || field.question || own || field.name).slice(0, MAX_LABEL);
    if (!field.label && field.kind !== 'tick') {
      if (before && before.text.length <= MAX_LABEL) { field.label = before.text; before.kind = 'used'; }
      else if (!before && !field.options) field.label = field.name.replace(/[_-]+/g, ' ').trim() || field.name;
    }
  });
}

// ---------- answers ----------
/** The preselected values, in the shape that checkForm takes. */
export function startValues(form) {
  return Object.fromEntries(form.fields.map((field) => {
    if (field.kind === 'card') return [field.id, null];
    if (!field.options) return [field.id, field.start];
    const picks = field.options.flatMap((option, i) => (option.on && !option.disabled ? [i] : []));
    return [field.id, { picks: field.kind === 'one' ? picks.slice(0, 1) : picks, other: null }];
  }));
}

/** { data, errors }: `data` is ready for `act.answer`, or null while something is wrong. */
export function checkForm(form, values) {
  const errors = {};
  const data = [];
  for (const field of form.fields) {
    const { value, error } = answerOf(field, values[field.id]);
    if (error) errors[field.id] = error;
    else if (value !== undefined) data.push([field.name, value]);
  }
  return { data: Object.keys(errors).length ? null : Object.fromEntries(data), errors };
}

const wrong = (why, limit) => ({ error: limit === undefined ? { why } : { why, limit } });

/** { value } (undefined: nothing to send) or { error }. */
function answerOf(field, value) {
  if (field.kind === 'card') return { value: value ?? undefined };
  if (field.options) return choiceOf(field, value);
  const text = String(value ?? '');
  return textAnswerOf(field, field.type === 'email' || field.type === 'url' ? text.trim() : text);
}

function choiceOf(field, { picks = [], other = null } = {}) {
  const chosen = field.options.filter((option, i) => picks.includes(i) && !option.disabled);
  const values = new Set(chosen.filter((option) => !option.shared).map((option) => option.value));
  // omp takes one free answer for each group, so everything that has no value of its own goes into that one text.
  const free = chosen.filter((option) => option.shared).map((option) => option.label);
  if (field.other && other !== null) {
    const text = other.trim();
    const same = field.options.find((option) => option.value === text);
    if (!text || text.length > MAX_TEXT || same?.disabled) return wrong('other');
    if (same && !same.shared) values.add(text); else if (!free.includes(text)) free.push(text);
  }
  const answers = free.length ? [...values, free.join(', ')] : [...values];
  if (field.kind === 'many') return answers.length || !field.required ? { value: answers } : wrong('choose');
  const [answer] = free.length ? answers.slice(-1) : answers;                   // "Other" wins over a button
  // An empty value is the entry "Please choose" of a list.
  if (!answer) return field.required ? wrong('choose') : { value: undefined };
  return { value: answer };
}

function textAnswerOf(field, text) {
  if (!text.trim()) return field.required ? wrong('required') : { value: undefined };
  if (field.kind === 'number') {
    const number = Number(text);
    if (!Number.isFinite(number)) return wrong('number');
    if (number < field.min) return wrong('min', field.min);
    if (number > field.max) return wrong('max', field.max);
    return { value: number };
  }
  if (text.length < field.minLength) return wrong('short', field.minLength);
  const most = Math.min(field.maxLength ?? MAX_TEXT, MAX_TEXT);
  if (text.length > most) return wrong('long', most);
  if (field.type === 'email' && !/^[^\s@]+@[^\s@]+$/.test(text)) return wrong('email');
  if (field.type === 'url' && !URL.canParse(text)) return wrong('url');
  if (field.pattern && !fits(field.pattern, text)) return wrong('pattern');
  return { value: text };
}

/**
 * The whole value has to fit; a pattern that can't be read counts as none, as in a browser. A careless one like "(a+)+" can take for
 * ever on a text that does not fit, so such patterns are only used on short texts.
 */
const SLOW = /\([^()]*(?:[+*|]|\{\d+,\d*\})[^()]*\)(?:[+*]|\{\d+,\d*\})/;
function fits(pattern, text) {
  if (text.length > 1000 || (text.length > 20 && SLOW.test(pattern))) return true;
  try { return new RegExp(`^(?:${pattern})$`, 'v').test(text); } catch { return true; }
}
