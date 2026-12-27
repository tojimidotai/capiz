// integ-fix: unit tests for the AA contrast tuner's pure planning step (Capiz/Web/studio/contrast.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { planTokens, parseColor, contrast, over, mix, solveAlpha, solveTone, cssFor } from '../../../../Capiz/Web/studio/contrast.mjs';

const c = (hex) => parseColor(hex);
const base = (o = {}) => {
  const page = c('#0b0a14'); const surface = c('#181526');
  return {
    appBg: page, page, surface, sheet: c('#191629'), fg: c('#ece9f7'), inputBg: c('#100e1a'), sheetInputBg: c('#100e1a'), searchBg: c('#141220'),
    currentSurface: over([139, 108, 255, 0.2], surface), currentPage: over([139, 108, 255, 0.2], page), hoverSurface: over([236, 233, 247, 0.07], surface),
    accent: c('#8b6cff'), ok: c('#2fe3c8'), accentText: c('#8b6cff'), okText: c('#2fe3c8'), warnText: c('#e0a43a'), dangerText: c('#ff6b81'),
    accentBadge: over([139, 108, 255, 0.24], surface), okBadge: over([47, 227, 200, 0.16], surface), warnBadge: over([224, 164, 58, 0.18], surface),
    dangerBadge: over([255, 107, 129, 0.16], surface), neutralBadge: over([236, 233, 247, 0.1], surface), monoBg: mix(surface, c('#8b6cff'), 0.3),
    focus: over([139, 108, 255, 0.9], surface), primaryBg: c('#6a4ce0'), primaryFg: c('#ffffff'), ...o,
  };
};

test('parse/over/mix/contrast basics', () => {
  assert.deepEqual(parseColor('rgba(10, 20, 30, 0.5)'), [10, 20, 30, 0.5]);
  assert.deepEqual(parseColor('color(srgb 1 0 0 / 50%)'), [255, 0, 0, 0.5]);
  assert.ok(Math.abs(contrast(c('#000000'), c('#ffffff')) - 21) < 0.01);
  assert.deepEqual(over([255, 255, 255, 0.5], [0, 0, 0, 1]).map(Math.round), [128, 128, 128, 1]);
});

test('solveAlpha and solveTone return the smallest correction', () => {
  const bg = c('#ffffff');
  const a = solveAlpha(c('#000000'), [bg], 0.3);
  assert.ok(a >= 0.3 && contrast(over([0, 0, 0, a], bg), bg) >= 4.6);
  assert.equal(solveTone(c('#000000'), c('#000000'), [bg]), null, 'a passing tone is left alone');
  const fixed = solveTone(c('#c98a1a'), c('#000000'), [bg]);
  assert.ok(fixed && contrast(fixed, bg) >= 4.6);
});

test('studio dark: the raw accent on accent-soft badges is lifted to AA; passing tokens are not written', () => {
  const plan = planTokens(base());
  assert.ok(plan.ui['--hs-accent-text'], 'accent text tuned');
  const at = c(plan.ui['--hs-accent-text']);
  assert.ok(contrast(at, base().accentBadge) >= 4.6 && contrast(at, base().monoBg) >= 4.6);
  assert.equal(plan.ui['--hs-text-2'], undefined, 'text-2 already passes');
});

test('a theme whose ok colour is its accent gets its own green', () => {
  const plan = planTokens(base({ ok: c('#8b6cff'), okText: c('#8b6cff'), okBadge: over([139, 108, 255, 0.16], c('#181526')) }));
  assert.ok(plan.ui['--hs-ok'] && plan.ui['--hs-ok'] !== '#8b6cff');
  assert.ok(plan.ui['--hs-ok-text']);
});

test('a near-black primary on a near-black page becomes the accent with a readable label', () => {
  const plan = planTokens(base({ primaryBg: c('#03020d'), primaryFg: c('#eeeaff'), accent: c('#b7a8ff') }));
  assert.equal(plan.ui['--hs-primary-bg'], '#b7a8ff');
  assert.ok(contrast(c(plan.ui['--hs-primary-fg']), c('#b7a8ff')) >= 4.6);
});

test('light theme with a weak foreground: text-2/3 fall back to a deeper shade, every tone reaches AA', () => {
  const page = c('#fdf6e3'); const surface = c('#fdf6e3');
  const m = base({ appBg: page, page, surface, sheet: surface, fg: c('#5c6a72'), inputBg: c('#ffffff'), sheetInputBg: c('#ffffff'), searchBg: page,
    currentSurface: over([141, 161, 1, 0.34], surface), currentPage: over([141, 161, 1, 0.34], page), hoverSurface: over([92, 106, 114, 0.06], surface),
    accent: c('#8da101'), ok: c('#8da101'), accentText: c('#76833c'), okText: c('#76833c'), warnText: c('#a3842f'), dangerText: c('#d15f5f'),
    accentBadge: over([141, 161, 1, 0.24], surface), okBadge: over([141, 161, 1, 0.16], surface), warnBadge: over([223, 160, 0, 0.18], surface),
    dangerBadge: over([248, 85, 82, 0.16], surface), neutralBadge: over([92, 106, 114, 0.1], surface), monoBg: mix(surface, c('#8da101'), 0.3),
    focus: over([141, 161, 1, 0.9], surface), primaryBg: c('#8da101'), primaryFg: c('#ffffff') });
  const plan = planTokens(m);
  for (const name of ['--hs-text-2', '--hs-text-3']) {
    const v = plan.ui[name]; assert.ok(v, name);
    const col = c(v) || parseColor(v);
    for (const bg of [page, m.currentSurface]) assert.ok(contrast(over(col, bg), bg) >= 4.5, `${name} on ${bg}`);
  }
  for (const name of ['--hs-accent-text', '--hs-warn-text', '--hs-danger-text']) {
    const col = c(plan.ui[name] || '#000000');
    assert.ok(contrast(col, surface) >= 4.5, name);
  }
});

test('cssFor writes important declarations for the page roots and the sidebar only', () => {
  const css = cssFor({ ui: { '--hs-text-2': '#111111' }, nav: { '--hs-nav-muted': '#222222' } });
  assert.match(css, /html\.hs-studio \.hs-ui \{\n {2}--hs-text-2: #111111 !important;/);
  assert.match(css, /html\.hs-desktop #hsSidebar \{\n {2}--hs-nav-muted: #222222 !important;/);
  assert.equal(cssFor({ ui: {}, nav: {} }), '');
});
