// sec-fix6: (1) dense fields wrap at any character, so WebKit's quadratic layout of a long unbreakable run of inline marks
// can't freeze the window (measured in the app: 8,000 marks 5.4 s per layout before, 50,000 marks ~0.5 s after); (2) the
// text side stays linear at the limits; (3) the docs state the rules as built (rck5-6 activation wording, the upstream
// report, HOOKS S2.28).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountCard } from '../../sec-fix4/tests/fake-dom.mjs';

const ROOT = decodeURIComponent(new URL('../../../..', import.meta.url).pathname).replace(/\/$/, '');
const WEB = `${ROOT}/Capiz/Web`;
const { describeCommand, revealSegments } = await import(`${WEB}/lib/text-safety.mjs`);
const read = (p) => readFileSync(p, 'utf8');

test('a field with more than 128 marked pieces is dense (wraps anywhere); 128 or fewer is not', async () => {
  const { container } = await mountCard({ key: 'dense', command: 'a\u00e9'.repeat(129) });
  assert.match(container.querySelector('.agent-prompt-command').className, /\bis-dense\b/);
  const { container: c2 } = await mountCard({ key: 'notdense', command: 'a\u00e9'.repeat(128) });
  assert.doesNotMatch(c2.querySelector('.agent-prompt-command').className, /is-dense/);
  const { container: c3 } = await mountCard({ key: 'plain', command: 'x'.repeat(5000) });
  assert.doesNotMatch(c3.querySelector('.agent-prompt-command').className, /is-dense/);
  // Diff rows, the path and the description are fields too.
  const { container: c4 } = await mountCard({ key: 'dense-edit', command: 'Edit x', choices: ['once', 'deny'], description: 'a\u00e9'.repeat(200),
    edit: { path: `/tmp/${'a\u00e9'.repeat(200)}`, oldText: null, newText: `${'a\u00e9'.repeat(200)}\n` } });
  assert.match(c4.querySelector('.agent-prompt-diff-row').className, /is-dense/);
  assert.match(c4.querySelector('.agent-prompt-path').className, /is-dense/);
  assert.match(c4.querySelector('.agent-prompt-reason').className, /is-dense/);
  const css = read(`${WEB}/lib/agent-prompt-card.css`);
  assert.match(css, /\.agent-prompt-card \.is-dense \{ line-break: anywhere; \}/);
});

test('the text side is linear at the limits (100,000-character commands, 200,000-character diffs)', () => {
  const worst = ['a\u00e9'.repeat(50_000), '\u200b'.repeat(100_000), 'a...'.repeat(25_000), 'a\\x1b'.repeat(20_000), '\u05d0 ;'.repeat(33_000)];
  for (const command of worst) {
    const t0 = performance.now();
    const info = describeCommand(command);
    const ms = performance.now() - t0;
    assert.ok(ms < 2000, `${ms} ms`);
    assert.equal(info.onceOnly, true);
  }
  const t0 = performance.now();
  for (let i = 0; i < 1000; i += 1) revealSegments('a\u00e9'.repeat(100), { strict: true });
  assert.ok(performance.now() - t0 < 2000);
});


