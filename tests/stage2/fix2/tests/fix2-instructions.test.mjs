// fix2: recheck-4 — a kept Instructions draft restored after the saved SOUL text changed elsewhere: Revert puts back the
// text that is saved NOW (not the draft's old base), Save still asks the conflict question, and the kept draft keeps
// the text it started from. The real createInstructions runs against a tiny fake kit/DOM.
// Run: node --test tests/stage2/fix2/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
if (typeof globalThis.addEventListener !== 'function') {
  const target = new EventTarget();
  globalThis.addEventListener = target.addEventListener.bind(target);
  globalThis.removeEventListener = target.removeEventListener.bind(target);
  globalThis.dispatchEvent = target.dispatchEvent.bind(target);
}
const { createInstructions } = await import(pathToFileURL(join(WEB, 'studio/pages/agents/instructions.mjs')).href);

class El {
  constructor(tag) { this.tag = tag; this.children = []; this.hidden = false; this.value = ''; this.textContent = ''; this.listeners = {}; this.readOnly = false; this.title = ''; this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false }; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  replaceChildren(...children) { this.children = children; }
  get firstChild() { return this.children[0] || null; }
  focus() {}
  fire(type) { for (const fn of this.listeners[type] || []) fn({}); }
}
const find = (node, tag) => {
  if (!node || typeof node !== 'object') return null;
  if (node.tag === tag) return node;
  for (const child of node.children || []) { const hit = find(child, tag); if (hit) return hit; }
  return null;
};

function setup({ saved, draft, confirmAnswer = true, sheetAnswer = 'cancel' }) {
  const out = { puts: [], stored: undefined, removed: 0, toasts: [], buttons: {}, sheets: 0, confirms: 0, saved };
  const h = (tag, opts = {}, ...children) => {
    const el = new El(tag);
    if (opts?.text) el.textContent = opts.text;
    if (opts?.hidden) el.hidden = true;
    el.children = children.flat().filter(Boolean).map((c) => (c && c.el ? c.el : c));
    return el;
  };
  const kit = {
    h,
    segmented: () => ({ el: h('div') }),
    button: ({ label, onClick }) => {
      const handle = { el: h('button'), label, onClick, disabled: false, set(p) { if ('disabled' in p) this.disabled = p.disabled; }, setBusy() {} };
      out.buttons[label] = handle;
      return handle;
    },
    skeleton: () => h('div'),
    confirm: async () => { out.confirms += 1; return confirmAnswer; },
    sheet: () => { out.sheets += 1; return { result: Promise.resolve(sheetAnswer) }; },
    markdown: () => h('div'),
    errorState: () => h('div'),
    emptyState: () => h('div'),
    disableForReadOnly() {},
    readOnlyReason: () => '',
    errorTitle: () => 'error',
  };
  const ctx = {
    kit,
    fmt: { num: String },
    readOnly: false,
    common: (key) => key,
    toast: (toast) => out.toasts.push(toast),
    store: {
      get: async () => draft,
      set: async (_key, value) => { out.stored = value; },
      remove: async () => { out.removed += 1; },
    },
    api: { rest: async (_path, opts) => { out.puts.push(opts.body.content); out.saved = opts.body.content; } },
  };
  const data = { get: async () => ({ content: out.saved, exists: true }), invalidate() {} };
  const view = createInstructions({ ctx, t: (key) => key, data, name: 'bumble', rowOf: () => null });
  const area = () => find(view.el, 'textarea');
  return { view, area, out, kit };
}

const BASE = '# Bumble\nYou look after the household.';
const CHANGED = '# Bumble\nYou look after the household and the garden.'; // saved elsewhere since the draft began
const DRAFT = `${BASE}\n\nMY DRAFT LINE`;

test('recheck-4: Revert after a restored draft puts back the text saved now, not the draft\'s old base', async () => {
  const { view, area, out } = setup({ saved: CHANGED, draft: { text: DRAFT, base: BASE } });
  await view.load();
  assert.equal(area().value, DRAFT, 'the draft comes back');
  assert.equal(view.dirty(), true, '"Not saved" shows');
  await out.buttons.soulRevert.onClick();
  assert.equal(out.confirms, 1, 'Revert asks first');
  assert.equal(area().value, CHANGED, 'the editor holds the saved text');
  assert.equal(view.dirty(), false, 'and it is not reported as unsaved');
  assert.equal(out.buttons.save.disabled, true, 'Save is off because the editor matches what is saved');
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.ok(out.removed >= 1, 'the kept draft is forgotten');
});

test('recheck-4: Save of a restored draft still asks the conflict question (compares with the draft\'s own base)', async () => {
  const cancelled = setup({ saved: CHANGED, draft: { text: DRAFT, base: BASE }, sheetAnswer: 'cancel' });
  await cancelled.view.load();
  await cancelled.view.save();
  assert.equal(cancelled.out.sheets, 1, 'the "someone else changed these instructions" sheet');
  assert.deepEqual(cancelled.out.puts, [], 'Cancel writes nothing');

  const overwrite = setup({ saved: CHANGED, draft: { text: DRAFT, base: BASE }, sheetAnswer: 'overwrite' });
  await overwrite.view.load();
  await overwrite.view.save();
  assert.deepEqual(overwrite.out.puts, [DRAFT], 'Overwrite saves the draft');
  assert.equal(overwrite.view.dirty(), false);
  // After saving, Revert has nothing to put back (the saved text is the draft now).
  assert.equal(overwrite.out.buttons.soulRevert.disabled, true);
});

test('recheck-4: a draft whose base equals the saved text saves without a question; typing keeps the draft\'s own base', async () => {
  const plain = setup({ saved: BASE, draft: { text: DRAFT, base: BASE } });
  await plain.view.load();
  assert.equal(plain.area().value, DRAFT);
  plain.area().value = `${DRAFT} more`;
  plain.area().fire('input');
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.equal(plain.out.stored?.base, BASE, 'the kept draft still records the text it started from');
  await plain.view.save();
  assert.equal(plain.out.sheets, 0);
  assert.deepEqual(plain.out.puts, [`${DRAFT} more`]);

  const changed = setup({ saved: CHANGED, draft: { text: DRAFT, base: BASE } });
  await changed.view.load();
  changed.area().value = `${DRAFT} more`;
  changed.area().fire('input');
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.equal(changed.out.stored?.base, BASE, 'kept with the old base, so a relaunch still asks before overwriting');
});
