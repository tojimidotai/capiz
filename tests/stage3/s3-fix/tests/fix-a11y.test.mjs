// s3-fix (W6): s3-rev-a11y-1 (the "/" palette's highlighted option is the message field's aria-activedescendant),
// s3-rev-a11y-2 (a kit.confirm over a kit sheet: only the top sheet holds focus) and s3-rev-a11y-4 (the room's "@"
// list in composer v2). Pure helpers run directly; kit internals run in a vm sandbox or are checked in the source.
// Live checks: NOTES.md (a11y1.sh, a11y2.sh, a11y4.sh on the dev instance).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { extractFunctions } from '../../../steerfix/tests/extract.mjs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const KIT_SRC = readFileSync(new URL('studio/kit.mjs', WEB), 'utf8');
const CMP_SRC = readFileSync(new URL('native/composer.mjs', WEB), 'utf8');
const composer = await import(new URL('native/composer.mjs', WEB).href);
const STRINGS = (await import(new URL('native/composer-strings.mjs', WEB).href)).default;

function holdSandbox() {
  const listeners = new Set();
  const doc = { addEventListener: (t, fn) => listeners.add(fn), removeEventListener: (t, fn) => listeners.delete(fn) };
  const ctx = { doc: () => doc, inKitOverlay: (node) => Boolean(node && node.overlay) };
  vm.createContext(ctx);
  vm.runInContext(`${extractFunctions(KIT_SRC, ['holdKitFocus'])}\nthis.holdKitFocus = holdKitFocus;`, ctx);
  const fire = (target) => { for (const fn of [...listeners]) fn({ target }); };
  return { ctx, fire };
}
function box(name, log) {
  const inside = new Set();
  const first = { name: `${name}-first`, focus: () => log.push(`${name}-first`) };
  inside.add(first);
  return { hidden: false, contains: (n) => inside.has(n), focus: () => log.push(name), first, add: (n) => inside.add(n) };
}

test('a11y-2: a sheet with another sheet above it holds nothing; the top sheet still pulls stray focus back', () => {
  const { ctx, fire } = holdSandbox();
  const log = [];
  const card = box('card', log);
  const confirm = box('confirm', log);
  const stack = ['card'];
  const cardHold = ctx.holdKitFocus(card, () => card.first, () => stack[stack.length - 1] === 'card');
  cardHold.start();
  stack.push('confirm');
  const confirmHold = ctx.holdKitFocus(confirm, () => confirm.first, () => stack[stack.length - 1] === 'confirm');
  confirmHold.start();
  const discard = { name: 'discard' };
  confirm.add(discard);
  fire(discard); // focus on the confirm's Discard: nobody pulls it away
  assert.deepEqual(log, []);
  fire(card.first); // focus wandered into the card behind the confirm: only the confirm pulls it back
  assert.deepEqual(log, ['confirm-first']);
  fire({ overlay: true });
  assert.deepEqual(log, ['confirm-first'], 'an overlay above is left alone');
  stack.pop(); confirmHold.stop();
  fire({ name: 'outside' });
  assert.deepEqual(log, ['confirm-first', 'card-first'], 'the card holds focus again once it is on top');
  // popovers (no isTop) behave as before
  const pop = box('pop', []);
  const popLog = [];
  pop.focus = () => popLog.push('pop');
  const popHold = ctx.holdKitFocus(pop, () => null);
  popHold.start();
  fire({ name: 'elsewhere' });
  assert.ok(popLog.includes('pop'));
});

test('a11y-2: kit.sheet passes its own top-of-stack test to the focus hold', () => {
  const sheetSrc = KIT_SRC.slice(KIT_SRC.indexOf('export function sheet('), KIT_SRC.indexOf('export function openSheetCount('));
  assert.match(sheetSrc, /holdKitFocus\(panel, \(\) => focusables\(panel\)\[0\] \|\| panel, \(\) => sheetStack\[sheetStack\.length - 1\] === handle\)/);
  assert.match(KIT_SRC, /if \(typeof isTop === 'function' && !isTop\(\)\) return;/);
});

test('a11y-1: an attached palette sets aria-activedescendant on the element whose aria-controls names its list', () => {
  const pal = KIT_SRC.slice(KIT_SRC.indexOf('export function palette('), KIT_SRC.indexOf('export function popover('));
  assert.match(pal, /const owner = input \|\| controlOwner\(\);/);
  assert.match(pal, /function controlOwner\(\) \{[\s\S]*?anchor\.getAttribute\('aria-controls'\) === list\.id\) return anchor;[\s\S]*?anchor\.querySelectorAll\('\[aria-controls\]'\)[\s\S]*?\n  \}/);
  assert.match(pal, /const owner = input \? null : controlOwner\(\);\n\s+if \(owner\) owner\.removeAttribute\('aria-activedescendant'\);/);
  const open = CMP_SRC.slice(CMP_SRC.indexOf('export function openPalette('), CMP_SRC.indexOf('function closePalette('));
  assert.ok(open.indexOf('claimFieldPopup(input, palette.listId);') > 0 && open.indexOf('claimFieldPopup(input, palette.listId);') < open.indexOf('palette.setQuery(query);'), 'the field names the list before the first render');
  assert.match(CMP_SRC, /function claimFieldPopup\(input, listId\) \{\n\s+if \(!input\) return;\n\s+input\.setAttribute\('role', 'combobox'\);\n\s+input\.setAttribute\('aria-controls', listId\);/);
  assert.match(CMP_SRC, /function releaseFieldPopup\(input\) \{[\s\S]*?removeAttribute\('aria-activedescendant'\);[\s\S]*?removeAttribute\('role'\);[\s\S]*?removeAttribute\('aria-expanded'\);/); // s3-fix2 (rc-3): removed, not "false"
});

test('a11y-4: mentionQuery finds "@query" at the caret only at a word start, with a space or the end after it', () => {
  const q = composer.mentionQuery;
  assert.deepEqual(q('@', 1), { query: '', start: 0, end: 1 });
  assert.deepEqual(q('hello @ju', 9), { query: 'ju', start: 6, end: 9 });
  assert.deepEqual(q('hi @ju there', 6), { query: 'ju', start: 3, end: 6 });
  assert.equal(q('mail@ju', 7), null, 'not inside a word (an email address)');
  assert.equal(q('@juniper ', 9), null, 'a finished mention');
  assert.equal(q('@ju', 0), null);
  assert.equal(q('@juxx', 3), null, 'the caret inside a word');
  assert.equal(q('@ju.n', 5), null);
  assert.equal(q(`@${'a'.repeat(65)}`, 66), null);
  assert.deepEqual(q('line one\n@d', 11), { query: 'd', start: 9, end: 11 });
});

test('a11y-4: insertMention and mentionSections (members, then everyone; bad handles dropped)', () => {
  assert.deepEqual(composer.insertMention('hello @ju', { start: 6, end: 9 }, 'juniper'), { value: 'hello @juniper ', caret: 15 });
  assert.deepEqual(composer.insertMention('x', { start: 0, end: 1 }, 'bad handle'), { value: 'x', caret: 1 });
  const t = (k) => STRINGS[k];
  const [section] = composer.mentionSections([{ profile: 'bumble', title: 'Bumble' }, { profile: 'desk', title: '' }, { profile: 'bad name' }, { profile: 'bumble', title: 'Again' }], { t });
  assert.equal(section.title, 'Who answers');
  assert.deepEqual(section.items.map((i) => [i.title, i.subtitle, i.token]), [['Bumble', '@bumble', 'bumble'], ['desk', '@desk', 'desk'], ['Everyone in the room', '@everyone', 'everyone']]);
});

test('a11y-4: the list opens only in a room, takes the keys first, and inserts instead of sending', () => {
  const sync = CMP_SRC.slice(CMP_SRC.indexOf('function syncMentions('), CMP_SRC.indexOf('function pickMention('));
  assert.match(sync, /ctx\.kind === 'room'/);
  assert.match(sync, /claimFieldPopup\(input, palette\.listId\);/);
  const keys = CMP_SRC.slice(CMP_SRC.indexOf('function onDocumentKey('), CMP_SRC.indexOf('function onShelfKey('));
  assert.ok(keys.indexOf('view.mentions?.isOpen()') > 0 && keys.indexOf('view.mentions?.isOpen()') < keys.indexOf('view.palette?.isOpen()'));
  assert.match(keys, /if \(view\.mentions\.handleKey\(event\)\) \{\n\s+event\.stopImmediatePropagation\(\);/);
  for (const key of ['mentionTitle', 'mentionEveryone', 'mentionEmpty', 'hintInsert']) assert.equal(typeof STRINGS[key], 'string', key);
  assert.equal(STRINGS.placeholderRoom, 'Message the room. Type @ to pick who answers.');
});
