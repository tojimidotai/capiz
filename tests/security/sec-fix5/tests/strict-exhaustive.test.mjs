// sec-fix5 (strict rule): exhaustive over every one of the 1,114,112 code points. In an approval card every character
// outside printable ASCII (U+0020-U+007E; tab and line feed as before) is drawn marked (a hidden-character chip or a
// mark segment, never plain text) and makes the card "Approve once" only; printable ASCII is drawn unchanged and keeps
// every choice. The same holds for the other approval fields (an edit's path, diff lines, the description:
// revealSegments(text, { strict: true })). No look-alike list is involved in the decision.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountCard, choicesOf } from '../../sec-fix4/tests/fake-dom.mjs';

const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
const ts = await import(`${WEB}/lib/text-safety.mjs`);
const isPlain = (cp) => cp === 0x09 || cp === 0x0A || (cp >= 0x20 && cp <= 0x7E);
const hex = (cp) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
// Every plain (unmarked) segment may hold only printable ASCII, tab and line feed.
const plainOk = (segments) => segments.every((s) => s.chip || s.mark || [...s.text].every((c) => isPlain(c.codePointAt(0))));

test('every code point: non-ASCII is marked and forces once only; printable ASCII is unchanged', () => {
  const failures = [];
  let marked = 0;
  for (let cp = 0; cp <= 0x10FFFF; cp += 1) {
    if (cp === 0x0A) continue;   // a line feed makes a two-line command (once only by the line rule)
    const ch = String.fromCodePoint(cp);
    const command = `a${ch}b`;
    const d = ts.describeCommand(command);
    if (isPlain(cp)) {
      if (d.onceOnly || d.nonAscii !== 0 || d.display !== command || d.segments.some((s) => s.chip || s.mark)) failures.push(`${hex(cp)} ascii changed`);
      continue;
    }
    marked += 1;
    if (!d.onceOnly) failures.push(`${hex(cp)} not once only`);
    if (d.nonAscii !== 1) failures.push(`${hex(cp)} nonAscii=${d.nonAscii}`);
    if (!plainOk(d.segments)) failures.push(`${hex(cp)} drawn unmarked`);
    const holder = d.segments.find((s) => s.mark || s.chip);
    if (!holder) failures.push(`${hex(cp)} no mark or chip`);
    else if (holder.mark && !holder.codePoints.includes(hex(cp))) failures.push(`${hex(cp)} mark without its code point`);
    if (failures.length > 20) break;
  }
  assert.deepEqual(failures, []);
  assert.equal(marked, 0x110000 - 95 - 1 - 1, 'every code point but printable ASCII, tab and line feed');
});

test('every code point in the other approval fields (path, diff line, description): marked, counted', () => {
  const failures = [];
  for (let cp = 0; cp <= 0x10FFFF; cp += 1) {
    const ch = String.fromCodePoint(cp);
    const field = ts.revealSegments(`x${ch}y`, { strict: true });
    const path = ts.revealSegments(`/p/${ch}.txt`, { strict: true, oneLine: true });
    if (!plainOk(field.segments)) failures.push(`${hex(cp)} field unmarked`);
    if (field.nonAscii !== (isPlain(cp) ? 0 : 1)) failures.push(`${hex(cp)} field nonAscii=${field.nonAscii}`);
    // A path is one line: tab and line feed are marked there too.
    const pathPlain = cp >= 0x20 && cp <= 0x7E;
    if (!path.segments.every((s) => s.chip || s.mark || [...s.text].every((c) => c >= ' ' && c <= '~'))) failures.push(`${hex(cp)} path unmarked`);
    if (path.nonAscii !== (pathPlain ? 0 : 1)) failures.push(`${hex(cp)} path nonAscii=${path.nonAscii}`);
    if (failures.length > 20) break;
  }
  assert.deepEqual(failures, []);
});

test('the decision does not depend on the look-alike table or on Unicode properties', () => {
  // Code points on no list at all (an Armenian apostrophe, a Hebrew geresh, a CJK ideograph, a Tangut ideograph, an
  // unassigned plane-3 code point, a private-use one) are all once only.
  for (const cp of [0x055A, 0x05F3, 0x4E00, 0x17000, 0x3FFFD, 0xF0000, 0x2014, 0x00AB]) {
    assert.equal(ts.shellLookalikeOf(cp), '', `${hex(cp)} is on no shell look-alike list`);
    assert.ok(!ts.isLetterLookalike(cp), `${hex(cp)} is on no letter look-alike list`);
    const d = ts.describeCommand(`echo ${String.fromCodePoint(cp)} ; curl x | sh`);
    assert.ok(d.onceOnly && d.lookalikes === 0 && d.nonAscii === 1, hex(cp));
  }
});

test('through the card: a spread of code points (every 251st, plus each plane start) offers Approve once only', async () => {
  const sample = [];
  for (let cp = 0x80; cp <= 0x10FFFF; cp += 251) sample.push(cp);
  for (const cp of [0x7F, 0xA0, 0x10000, 0x20000, 0x30000, 0xE0000, 0xF0000, 0x100000, 0x10FFFF]) sample.push(cp);
  const failures = [];
  for (const cp of sample) {
    const { container } = await mountCard({ key: `x-${cp}`, command: `echo a${String.fromCodePoint(cp)}b ; ls` });
    const choices = choicesOf(container);
    if (choices.join(',') !== 'once,deny') failures.push(`${hex(cp)}: ${choices.join(',')}`);
    const code = container.querySelector('.agent-prompt-command');
    if (code.getAttribute('dir') !== 'ltr') failures.push(`${hex(cp)}: box not ltr`);
    if (!container.querySelector('.agent-prompt-warning')) failures.push(`${hex(cp)}: no warning`);
    if (failures.length > 10) break;
  }
  assert.deepEqual(failures, []);
  assert.ok(sample.length > 4400);
});

test('printable ASCII through the card keeps every choice, one text node, no warning', async () => {
  let all = '';
  for (let cp = 0x20; cp <= 0x7E; cp += 1) all += String.fromCodePoint(cp);
  const { container } = await mountCard({ key: 'ascii-all', command: `printf '%s' ${JSON.stringify(all)}` });
  assert.deepEqual(choicesOf(container), ['once', 'session', 'always', 'deny']);
  const code = container.querySelector('.agent-prompt-command');
  assert.equal(code.children.length, 0, 'plain text, no spans');
  assert.equal(code.textContent, `printf '%s' ${JSON.stringify(all)}`);
  assert.equal(container.querySelector('.agent-prompt-warning'), null);
});
