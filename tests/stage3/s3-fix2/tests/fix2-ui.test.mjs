// s3-fix2 (closing fix pass): rc-3 (no leftover combobox attributes), matrix-b H1 (custom light composer on
// paper-side ink), matrix-a M2/M4 (marks tuned by contrast.mjs), matrix-b M1/M2 (Swift: title appearance, quick-ask
// hint colour). Pure functions, the real code in vm sandboxes, and source/CSS rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { extractFunctions } from '../../../steerfix/tests/extract.mjs';

const ROOT = new URL('../../../../Capiz/', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8');
const m = await import(new URL('Web/studio/contrast.mjs', ROOT).href);
const c = (h) => m.parseColor(h);

// ---------- rc-3 ----------
test('rc-3: closing the palette or mention list takes every combobox attribute off #promptInput', () => {
  const src = read('Web/native/composer.mjs');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${extractFunctions(src, ['claimFieldPopup', 'releaseFieldPopup'])}\nthis.api = { claimFieldPopup, releaseFieldPopup };`, ctx);
  const attrs = new Map();
  const input = { setAttribute: (k, v) => attrs.set(k, String(v)), removeAttribute: (k) => attrs.delete(k) };
  ctx.api.claimFieldPopup(input, 'hsPal1List');
  assert.equal(attrs.get('role'), 'combobox');
  assert.equal(attrs.get('aria-expanded'), 'true');
  input.setAttribute('aria-activedescendant', 'hsPal1O0_1');
  ctx.api.releaseFieldPopup(input);
  assert.deepEqual([...attrs.keys()], [], 'the textarea has none of them again (it kept aria-expanded="false" and aria-autocomplete before)');
});

// ---------- matrix-b H1 ----------
test('H1: in a custom theme the composer card, its pill and the drop card re-derive their tokens from ink (all three shell.css blocks)', () => {
  const css = read('Web/studio/shell.css');
  const C = 'html.hs-studio[data-hermes-theme^="custom:"]';
  const roots = ':is(.hs-cmp-card, .hs-cmp-notices-more, .hs-cmp-drop-card)';
  assert.ok(css.includes(`html.hs-studio,\n${C} .hs-ui,\n${C} ${roots} {\n  --hs-z:`), 'the token block');
  assert.ok(css.includes(`${C}[data-hermes-mode="light"] .hs-ui,\n${C}[data-hermes-mode="light"] ${roots} {`), 'the light block');
  assert.ok(css.includes(`${C} .hs-ui,\n${C} ${roots} {\n  --hermes-fg: var(--hermes-ink);`), 'the ink remap');
  assert.ok(!/oklch\(from|color\(from/.test(css), 'no relative colour syntax');
  // cssFor writes the content tokens on the same roots (the first block keeps its old shape for existing tests).
  const out = m.cssFor({ ui: { '--hs-text-3': '#596164' }, nav: {}, root: {} });
  assert.match(out, /^html\.hs-studio \.hs-ui \{\n {2}--hs-text-3: #596164 !important;\n\}\n/);
  assert.ok(out.includes(`${C} ${roots} {\n  --hs-text-3: #596164 !important;\n}`));
  // Harbor test (the matrix theme): ink and the 0.62 caption recipe on the white input fill.
  const ink = c('#1f2a2e'); const input = c('#ffffff');
  assert.ok(m.contrast(ink, input) >= 4.5);
  assert.ok(m.contrast(c('#ffffff'), input) < 1.01, 'what it was: the shell foreground on paper');
  // The plain 0.62 caption recipe is a hair under AA on white (≈ 4.4): the tuned content token written on the card
  // (cssFor above) is what clears it (measured 6.29 live).
  const g = (h) => c(h);
  const ui = m.planTokens({ appBg: g('#f3f1ea'), page: g('#f3f1ea'), surface: g('#fffdf7'), sheet: g('#fffdf7'), fg: ink, inputBg: input, sheetInputBg: input,
    searchBg: g('#f3f1ea'), currentSurface: g('#f0d9cf'), currentPage: g('#eed6cb'), hoverSurface: g('#f1efe8'), accent: g('#c2410c'), ok: g('#2f9e6b') }).ui;
  const text3 = c(ui['--hs-text-3'] || 'rgba(31, 42, 46, 0.62)');
  assert.ok(m.contrast(text3[3] < 1 ? m.over(text3, input) : text3, input) >= 4.5, `caption / placeholder / + and mic glyphs: ${ui['--hs-text-3']}`);
});

// ---------- matrix-a M2, M4 ----------
test('M2: the waiting "!" is picked against the amber: ≥ 3:1 in all five themes (white was 1.64 on Capiz dark)', () => {
  for (const [theme, warn] of [['studio dark', '#f5c26b'], ['studio light', '#8a5a00'], ['midnight dark', '#c98a1a'], ['classic light', '#825d02'], ['custom', '#c98a1a']]) {
    const glyph = c(m.onTone(c(warn)));
    assert.ok(m.contrast(glyph, c(warn)) >= 3, `${theme}: ${m.onTone(c(warn))} on ${warn}`);
  }
  assert.equal(m.onTone(c('#f5c26b')), '#1d1d1f');
  assert.equal(m.onTone(c('#8a5a00')), '#ffffff', 'white kept where it passes');
  const kit = read('Web/studio/kit.css');
  assert.match(kit, /\[data-state="waiting"\] \.hs-k-av-dot::after \{ content: "!"; color: var\(--hs-on-warn, #fff\);/);
  const shell = read('Web/studio/shell.css');
  assert.match(shell, /--hs-on-warn: #1d1d1f;\n\}\nhtml\.hs-desktop\[data-hermes-effective-mode="light"\] \{ --hs-glow-alpha: 0\.16; --hs-on-warn: #fff; \}/, 'fallbacks before the tuner runs');
});

test('M4: on a custom light theme\'s dark shell the new dot, the room fail dot and the start links are tuned (planSignal)', () => {
  const shell = c('#0b4a40');
  const plan = m.planSignal({ theme: 'custom:x', mode: 'light', accent: c('#c2410c'), ink: c('#1f2a2e'), navBg: shell,
    navCurrent: m.over([194, 65, 12, 0.34], shell), page: c('#f3f1ea'), surface: c('#fffdf7'), warn: c('#c98a1a'), danger: c('#b42318') });
  assert.ok(m.contrast(c(plan['--hs-ring']), shell) >= 3, 'new dot (ring tone)');
  assert.ok(m.contrast(c(plan['--hs-danger-mark']), shell) >= 3, `fail dot ${plan['--hs-danger-mark']} (1.54 before)`);
  assert.ok(m.contrast(c(plan['--hs-shell-accent-text']), shell) >= 4.5, `start links ${plan['--hs-shell-accent-text']} (1.96 before)`);
  assert.ok(m.contrast(c(plan['--hs-on-warn']), c('#c98a1a')) >= 3);
  // Built-in themes whose accent already passes keep it.
  const studio = m.planSignal({ theme: 'studio', mode: 'dark', accent: c('#8b6cff'), ink: c('#ece9f7'), navBg: c('#0b0a14') });
  assert.equal(studio['--hs-shell-accent-text'], '#8b6cff');
  // Content roots get their own marks, measured on the page and surfaces (a shell-tuned red would be pale on paper).
  const g = (h) => c(h);
  const base = { appBg: g('#f3f1ea'), page: g('#f3f1ea'), surface: g('#fffdf7'), sheet: g('#fffdf7'), fg: g('#1f2a2e'), inputBg: g('#ffffff'), sheetInputBg: g('#ffffff'), searchBg: g('#f3f1ea'),
    currentSurface: g('#f0d9cf'), currentPage: g('#eed6cb'), hoverSurface: g('#f1efe8'), accent: g('#c2410c'), ok: g('#2f9e6b'), warnFill: g('#c98a1a'), dangerFill: g('#b42318') };
  const ui = m.planTokens(base).ui;
  assert.equal(ui['--hs-on-warn'], '#1d1d1f');
  assert.ok(m.contrast(c(ui['--hs-danger-mark']), g('#fffdf7')) >= 3);
});

test('M4: the CSS uses the tuned marks (with their old values as fallbacks) and keeps #6e6e73 off custom themes', () => {
  assert.match(read('Web/studio/kit.css'), /\[data-state="new"\] \.hs-k-av-dot \{ display: grid; background: var\(--hs-ring, var\(--hs-accent\)\); \}/);
  assert.match(read('Web/studio/team/rooms.css'), /background: var\(--hs-danger-mark, var\(--hs-danger, #e0475f\)\);/);
  const studio = read('Web/native/studio.css');
  assert.match(studio, /color: var\(--hs-shell-accent-text, rgb\(var\(--hermes-accent-rgb\)\)\);/);
  assert.match(studio, /html\.hs-native\[data-hermes-mode="light"\]:not\(\[data-hermes-theme\^="custom:"\]\) \.message-row\[data-role="assistant"\] > \.message-rail \{\n {2}color: #6e6e73;/);
  assert.match(studio, /html\.hs-native \.room-event-line \{\n {2}color: rgba\(var\(--hermes-fg-rgb\), 0\.72\);/);
});

// ---------- matrix-b M1, M2 (Swift) ----------
test('matrix-b M1/M2: the title bar shows no text of its own (macOS still gets the chat name); quick-ask hints use the secondary label colour', () => {
  // The DEV BUILD tab of the copy to try things in stands between #if HS_DEV and #endif: the everyday app has none of it.
  const mwc = read('Sources/App/MainWindowController.swift').replace(/#if HS_DEV\n[\s\S]*?#endif\n/g, '');
  assert.ok(!/NSTextField|hs\.title/.test(mwc), 'no label in the toolbar, so no capsule around it');
  assert.match(mwc, /window\?\.title = title\.isEmpty \? "Capiz" : title\n\s+window\?\.subtitle = subtitle\n/);
  assert.match(mwc, /\[Item\.sidebar, Item\.newChat, \.flexibleSpace, Item\.search, Item\.settings\]/);
  const qa = read('Sources/App/QuickAskPanel.swift');
  assert.match(qa, /hintsLabel\.textColor = \.secondaryLabelColor/);
  assert.ok(!/hintsLabel\.textColor = \.tertiaryLabelColor/.test(qa));
});
