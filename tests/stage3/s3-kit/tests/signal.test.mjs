// s3-kit: Stage 3 signal tokens (DESIGN-3 §3.1) computed by studio/contrast.mjs: --hs-signal-b (Capiz exact values,
// −110° OKLCH hue turn with lightness clamp for other themes, Mono = accent), --hs-on-signal (≥ 4.5:1 on the gradient's
// 30 % point) and --hs-ring (≥ 3:1 on the sidebar, a selected row, the page and surfaces), plus the CSS block.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const m = await import(new URL('studio/contrast.mjs', WEB).href);
const c = (hex) => m.parseColor(hex);

// Accents and backgrounds as the themes define them (sidepanel.css / sidepanel-themes.css).
const THEMES = [
  { theme: 'studio', mode: 'dark', accent: '#8b6cff', bg: '#0b0a14', surface: '#181526', ink: '#ece9f7' },
  { theme: 'studio', mode: 'light', accent: '#6a4ce0', bg: '#f6f4fb', surface: '#ffffff', ink: '#1c1830' },
  { theme: 'midnight', mode: 'dark', accent: '#b7a8ff', bg: '#03020d', surface: '#0d0b1f', ink: '#d9d2ff' },
  { theme: 'classic', mode: 'light', accent: '#825d02', bg: '#fbf8f1', surface: '#ffffff', ink: '#2a2116' },
  { theme: 'ember', mode: 'dark', accent: '#ff9d4d', bg: '#1a0f08', surface: '#24160c', ink: '#ffe7d0' },
  { theme: 'nous', mode: 'dark', accent: '#8bb7ff', bg: '#082f67', surface: '#0a3572', ink: '#edf4ff' },
  { theme: 'mono', mode: 'dark', accent: '#c9c9c9', bg: '#0d0d0d', surface: '#171717', ink: '#f1f1f1' },
  { theme: 'mono', mode: 'light', accent: '#d4d4d4', bg: '#ffffff', surface: '#f6f6f6', ink: '#111111' },
];
const hueDelta = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

test('Capiz theme: the designed values exactly', () => {
  assert.equal(m.signalB(c('#8b6cff'), { theme: 'studio', mode: 'dark' }), '#2fe3c8');
  assert.equal(m.signalB(c('#6a4ce0'), { theme: 'studio', mode: 'light' }), '#0c8f7d');
  assert.equal(m.signalB(c('#123456'), { theme: 'studio', mode: 'light' }), '#0c8f7d', 'Capiz ignores the accent value');
});

test('other themes: hue turned −110° in OKLCH, lightness clamped to 0.50-0.78, chroma kept unless out of gamut', () => {
  for (const t of THEMES.filter((x) => x.theme !== 'studio' && x.theme !== 'mono')) {
    const accent = c(t.accent);
    const out = c(m.signalB(accent, t));
    const [L0, C0, H0] = m.toOklch(accent);
    const [L1, C1, H1] = m.toOklch(out);
    assert.ok(hueDelta(H1, (H0 - 110 + 360) % 360) < 3, `${t.theme}: hue ${H1.toFixed(1)} vs ${((H0 - 110 + 360) % 360).toFixed(1)}`);
    assert.ok(L1 >= 0.495 && L1 <= 0.785, `${t.theme}: L ${L1.toFixed(3)}`);
    assert.ok(Math.abs(L1 - Math.min(0.78, Math.max(0.5, L0))) < 0.01, `${t.theme}: L follows the clamp`);
    assert.ok(C1 <= C0 + 0.005, `${t.theme}: chroma never grows`);
    assert.ok(C1 >= C0 * 0.5, `${t.theme}: chroma mostly kept (${C0.toFixed(3)} → ${C1.toFixed(3)})`);
  }
});

test('exact expected values for 4 themes (regression pins)', () => {
  assert.equal(m.signalB(c('#b7a8ff'), { theme: 'midnight', mode: 'dark' }), '#42d0bb');
  assert.equal(m.signalB(c('#ff9d4d'), { theme: 'ember', mode: 'dark' }), '#d09dff');
  assert.equal(m.signalB(c('#8bb7ff'), { theme: 'nous', mode: 'dark' }), '#7fcb8f');
  const classic = m.signalB(c('#825d02'), { theme: 'classic', mode: 'light' });
  assert.match(classic, /^#[0-9a-f]{6}$/);
  assert.equal(m.signalB(c('#825d02'), { theme: 'classic', mode: 'light' }), classic, 'deterministic');
});

test('Mono (chroma 0): the gradient end is the accent itself', () => {
  assert.equal(m.signalB(c('#c9c9c9'), { theme: 'mono', mode: 'dark' }), '#c9c9c9');
  assert.equal(m.signalB(c('#d4d4d4'), { theme: 'mono', mode: 'light' }), '#d4d4d4');
  assert.equal(m.signalB(c('#808080'), { theme: 'custom:grey' }), '#808080');
});

test('OKLCH round trip is exact for in-gamut colours', () => {
  for (const hex of ['#8b6cff', '#2fe3c8', '#0c8f7d', '#ffffff', '#000000', '#825d02']) {
    assert.equal(m.hex(m.fromOklch(m.toOklch(c(hex)))), hex);
  }
});

test('contrast probes: the Send glyph ≥ 4.5:1 at the 30 % point and rings ≥ 3:1 in every theme', () => {
  for (const t of THEMES) {
    const navBg = c(t.bg);
    const current = m.over([...c(t.accent).slice(0, 3), t.mode === 'light' ? 0.34 : 0.2], navBg);
    const plan = m.planSignal({ theme: t.theme, mode: t.mode, accent: c(t.accent), ink: c(t.ink), navBg, navCurrent: current, page: navBg, surface: c(t.surface) });
    // Content roots get their ring from ringTone on the page and surfaces.
    plan['--hs-ring'] = m.ringTone(c(t.accent), [navBg, current, c(t.surface)]);
    const mid = m.mix(c(t.accent), c(plan['--hs-signal-b']), 0.3);
    const glyph = c(plan['--hs-on-signal']);
    assert.ok(m.contrast(glyph, mid) >= 4.5, `${t.theme} ${t.mode}: glyph ${plan['--hs-on-signal']} on ${m.hex(mid)} = ${m.contrast(glyph, mid).toFixed(2)}`);
    const ring = c(plan['--hs-ring']);
    for (const bg of [navBg, current, c(t.surface)]) assert.ok(m.contrast(ring, bg) >= 3, `${t.theme} ${t.mode}: ring ${plan['--hs-ring']} on ${m.hex(bg)} = ${m.contrast(ring, bg).toFixed(2)}`);
  }
});

test('white glyph is kept where it passes (Capiz light) and replaced where it does not (Capiz dark)', () => {
  const light = m.planSignal({ theme: 'studio', mode: 'light', accent: c('#6a4ce0'), ink: c('#1c1830'), navBg: c('#f6f4fb') });
  assert.equal(light['--hs-on-signal'], '#ffffff');
  const dark = m.planSignal({ theme: 'studio', mode: 'dark', accent: c('#8b6cff'), ink: c('#ece9f7'), navBg: c('#0b0a14') });
  assert.notEqual(dark['--hs-on-signal'], '#ffffff');
});

test('planTokens adds the signal block only when measured; cssFor writes it on html.hs-desktop', () => {
  const css = m.cssFor({ ui: {}, nav: {}, root: { '--hs-signal-b': '#2fe3c8', '--hs-ring': '#8b6cff' } });
  assert.match(css, /html\.hs-desktop \{\n {2}--hs-signal-b: #2fe3c8 !important;\n {2}--hs-ring: #8b6cff !important;\n\}/);
  assert.equal(m.cssFor({ ui: {}, nav: {} }), '', 'older plans without a root block still work');
  assert.deepEqual(m.planSignal(null), {});
});

test('custom themes: a dark shell next to light content gets two rings, each ≥ 3:1 where it is drawn', () => {
  const shell = c('#0b4a40'); const shellCurrent = m.over([194, 65, 12, 0.2], shell);
  const page = c('#f3f1ea'); const surface = c('#fffdf7');
  const accent = c('#c2410c');
  const rootRing = c(m.planSignal({ theme: 'custom:x', mode: 'light', accent, navBg: shell, navCurrent: shellCurrent, page, surface })['--hs-ring']);
  for (const bg of [shell, shellCurrent]) assert.ok(m.contrast(rootRing, bg) >= 3, `root ring on ${m.hex(bg)}`);
  const uiRing = c(m.ringTone(accent, [page, surface]));
  for (const bg of [page, surface]) assert.ok(m.contrast(uiRing, bg) >= 3, `content ring on ${m.hex(bg)}`);
  assert.equal(m.ringTone(accent, [page, surface]), '#c2410c', 'the accent itself when it already passes');
  const impossible = m.ringTone(c('#808080'), [c('#000000'), c('#ffffff')]);
  assert.match(impossible, /^#[0-9a-f]{6}$/, 'no single colour passes on black and white: the best worst case is returned');
});

test('planTokens writes the content ring into the .hs-ui block when the signal was measured', () => {
  const g = (hex) => c(hex);
  const base = { appBg: g('#f3f1ea'), page: g('#f3f1ea'), surface: g('#fffdf7'), sheet: g('#fffdf7'), fg: g('#1f2a2e'), inputBg: g('#ffffff'), sheetInputBg: g('#ffffff'), searchBg: g('#f3f1ea'),
    currentSurface: g('#f0d9cf'), currentPage: g('#eed6cb'), hoverSurface: g('#f1efe8'), accent: g('#c2410c'), ok: g('#2f9e6b'), accentText: g('#c2410c'), okText: g('#2f9e6b'), warnText: g('#c98a1a'), dangerText: g('#b42318'),
    accentBadge: g('#f6e0d6'), okBadge: g('#e0f1e8'), warnBadge: g('#f7ecd6'), dangerBadge: g('#f5dcd9'), neutralBadge: g('#ebeae4'), monoBg: g('#f0d4c6'), focus: g('#c2410c'),
    signal: { theme: 'custom:x', mode: 'light', accent: g('#c2410c') }, nav: { fg: g('#ffffff'), bg: g('#0b4a40'), currentBg: g('#2f4a33') } };
  const plan = m.planTokens(base);
  assert.ok(plan.ui['--hs-ring'] && plan.root['--hs-ring']);
  assert.ok(m.contrast(c(plan.root['--hs-ring']), g('#0b4a40')) >= 3);
  assert.ok(m.contrast(c(plan.ui['--hs-ring']), g('#f3f1ea')) >= 3);
});
