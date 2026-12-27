/* Capiz: AA contrast tuning for the Stage 2 tokens (DESIGN §5.6, §4.8) and the Stage 3 signal tokens
 * (DESIGN-3 §3.1: --hs-signal-b, --hs-on-signal, --hs-ring; see planSignal).
 *
 * shell.css derives the secondary text, placeholder, status and accent tones from each theme with fixed alphas and
 * mixes (rgba(fg, .62), accent on accent-soft, …). With 13 built-in themes × light/dark plus any custom palette, fixed
 * recipes fall below WCAG AA somewhere (integ-matrix-a/b: classic captions 4.34, studio-dark accent badges 3.96,
 * everforest-light meta 2.5, custom warning 3.2…). This module measures the resolved theme once per appearance change
 * and writes the smallest correction that brings each token to ≥ 4.5:1 (text) or ≥ 3:1 (focus ring) on every surface
 * it is drawn on: the page, cards and groups, sheets, a selected (current) row and a hovered row. Tokens that already
 * pass keep their designed value, so well-tuned themes look exactly as before.
 *
 * Output: one <style id="hsContrastTokens"> with `!important` custom properties on the Stage 2 roots (.hs-ui), on
 * the sidebar nav and (Stage 3 signal tokens) on html.hs-desktop. Nothing else is touched; disabling the element restores the plain CSS recipes.
 */

const TEXT_MIN = 4.6;   // a hair over 4.5 so rounding in the compositor never lands under AA
const RING_MIN = 3.1;
const STYLE_ID = 'hsContrastTokens';

export function parseColor(value) {
  const s = String(value || '').trim();
  if (!s) return null;
  let m = s.match(/^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (m) return [+m[1], +m[2], +m[3], alpha(m[4])];
  m = s.match(/^color\(srgb\s+([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/);
  if (m) return [clamp255(m[1] * 255), clamp255(m[2] * 255), clamp255(m[3] * 255), alpha(m[4])];
  m = s.match(/^#([0-9a-f]{6})$/i);
  if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16), 1];
  if (s === 'transparent') return [0, 0, 0, 0];
  return null;
}
function alpha(raw) {
  if (raw === undefined) return 1;
  return raw.endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw);
}
function clamp255(v) { return Math.min(255, Math.max(0, Number(v))); }

export function over(top, under) {
  const a = top[3];
  return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
}
export function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, 1];
}
function luminance(c) {
  const f = (v) => { const x = clamp255(v) / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
export function hex(c) {
  return `#${c.slice(0, 3).map((v) => Math.round(clamp255(v)).toString(16).padStart(2, '0')).join('')}`;
}
function rgbList(c) { return c.slice(0, 3).map((v) => Math.round(clamp255(v))).join(', '); }

// ---------------------------------------------------------------------------------------------------------------
// Stage 3 signal tokens (DESIGN-3 §3.1): --hs-signal-b (gradient end), --hs-on-signal (glyph on the Send circle),
// --hs-ring (status rings). OKLCH maths in JS, because Stage 3 CSS never uses relative colour syntax (static row S13).

const srgbToLinear = (v) => { const x = clamp255(v) / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const linearToSrgb = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * (v ** (1 / 2.4)) - 0.055) * 255;

/** sRGB [r, g, b(, a)] (0-255) → OKLCH [L 0-1, C, H degrees]. */
export function toOklch(c) {
  const r = srgbToLinear(c[0]);
  const g = srgbToLinear(c[1]);
  const b = srgbToLinear(c[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return [L, Math.hypot(A, B), H];
}

function oklchToLinear([L, C, H]) {
  const rad = (H * Math.PI) / 180;
  const A = C * Math.cos(rad);
  const B = C * Math.sin(rad);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

/** OKLCH → sRGB (0-255). Out-of-gamut colours keep lightness and hue and lose chroma until they fit (CSS-style mapping). */
export function fromOklch(lch) {
  const inGamut = (rgb) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  let linear = oklchToLinear(lch);
  if (!inGamut(linear)) {
    let lo = 0;
    let hi = lch[1];
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear([lch[0], mid, lch[2]]))) lo = mid; else hi = mid;
    }
    linear = oklchToLinear([lch[0], lo, lch[2]]);
  }
  return [...linear.map((v) => clamp255(linearToSrgb(Math.min(1, Math.max(0, v))))), 1];
}

/** The Capiz theme's designed gradient ends (DESIGN-3 §3.1). */
export const STUDIO_SIGNAL_B = Object.freeze({ dark: '#2fe3c8', light: '#0c8f7d' });
export const SIGNAL_HUE_TURN = -110;
export const SIGNAL_L_MIN = 0.5;
export const SIGNAL_L_MAX = 0.78;
/** Below this OKLCH chroma the accent counts as grey (Mono): the gradient end is the accent itself. */
export const SIGNAL_GREY_CHROMA = 0.02;
const SIGNAL_INK = [28, 24, 48, 1]; // #1C1830, the design's ink for marks on light discs

/**
 * --hs-signal-b for an accent. Capiz: the designed values. Other themes: the accent turned −110° in OKLCH hue,
 * lightness clamped to 0.50-0.78, chroma kept (gamut-mapped). Mono (chroma ≈ 0): the accent. Returns '#rrggbb'.
 */
export function signalB(accent, { theme = '', mode = 'dark' } = {}) {
  if (theme === 'studio') return STUDIO_SIGNAL_B[mode === 'light' ? 'light' : 'dark'];
  if (!accent) return null;
  const [L, C, H] = toOklch(accent);
  if (C < SIGNAL_GREY_CHROMA) return hex(accent);
  const L2 = Math.min(SIGNAL_L_MAX, Math.max(SIGNAL_L_MIN, L));
  const H2 = (((H + SIGNAL_HUE_TURN) % 360) + 360) % 360;
  return hex(fromOklch([L2, C, H2]));
}

/**
 * A ring colour ≥ 3:1 on every background (pure): the accent if it passes, else the accent mixed toward black or white,
 * whichever reaches the threshold (or, when no single colour can, the one with the best worst-case contrast).
 */
export function ringTone(accent, bgs, min = RING_MIN) {
  const list = (bgs || []).filter(Boolean);
  if (!accent || !list.length) return accent ? hex(accent) : null;
  const worst = (col) => Math.min(...list.map((bg) => contrast(col, bg)));
  if (worst(accent) >= min) return hex(accent);
  const candidates = [[0, 0, 0, 1], [255, 255, 255, 1]].map((toward) => solveTone(accent, toward, list, min) || toward);
  const passing = candidates.filter((col) => worst(col) >= min);
  // Prefer the passing candidate closest to the accent (least mixed); else the best worst-case.
  const pick = passing.length
    ? passing.reduce((best, col) => (Math.hypot(...col.slice(0, 3).map((v, i) => v - accent[i])) < Math.hypot(...best.slice(0, 3).map((v, i) => v - accent[i])) ? col : best))
    : candidates.reduce((best, col) => (worst(col) > worst(best) ? col : best));
  return hex(pick);
}

/** s3-fix2 (matrix-a M2): the glyph colour on a filled mark (the waiting dot's "!"): white or the dark label ink,
 * whichever measures higher on that fill (one of them always clears 4.5:1). Returns '#rrggbb'. */
export const MARK_INK = Object.freeze([29, 29, 31, 1]); // #1d1d1f
export function onTone(fill) {
  if (!fill) return null;
  const WHITE = [255, 255, 255, 1];
  return hex(contrast(WHITE, fill) >= contrast(MARK_INK, fill) ? WHITE : MARK_INK);
}

/**
 * Pure planning step for the Stage 3 tokens. s: { theme, mode, accent, ink?, navBg?, navCurrent?, page?, surface? }
 * (opaque colours). Returns declarations for html.hs-desktop: --hs-signal-b, --hs-on-signal (white unless it measures
 * under AA on the gradient's 30 % point, then the better of the theme ink and the design ink, tuned further if needed),
 * and --hs-ring (the accent tuned to ≥ 3:1 on the sidebar and a selected sidebar row; the window root, i.e. the sidebar
 * and the chat column. Content roots (.hs-ui pages, sheets, palettes) get their own ring from planTokens, measured on
 * the page and surfaces, because custom themes put a dark shell next to light content).
 */
export function planSignal(s) {
  const out = {};
  if (!s || !s.accent) return out;
  const b = signalB(s.accent, s);
  out['--hs-signal-b'] = b;
  const mid = mix(s.accent, parseColor(b), 0.3);
  const WHITE = [255, 255, 255, 1];
  let glyph = WHITE;
  if (contrast(WHITE, mid) < TEXT_MIN) {
    glyph = [s.ink, SIGNAL_INK].filter(Boolean).reduce((best, c) => (contrast(c, mid) > contrast(best, mid) ? c : best), WHITE);
    if (contrast(glyph, mid) < TEXT_MIN) {
      const toward = contrast([0, 0, 0, 1], mid) >= contrast(WHITE, mid) ? [0, 0, 0, 1] : WHITE;
      glyph = solveTone(glyph, toward, [mid]) || glyph;
    }
  }
  out['--hs-on-signal'] = hex(glyph);
  const ringBgs = [s.navBg, s.navCurrent].filter(Boolean);
  out['--hs-ring'] = ringTone(s.accent, ringBgs.length ? ringBgs : [s.page, s.surface].filter(Boolean));
  // s3-fix2 (matrix-a M2, M4): marks and links drawn on the window root (the sidebar and the chat column; in a custom
  // light theme that is the dark shell): the waiting dot's glyph, the room "couldn't answer" dot (≥ 3:1) and the
  // direct-start links (accent text, ≥ 4.5:1 on the shell).
  const shellBgs = s.navBg ? [s.navBg] : [s.page].filter(Boolean);
  if (s.warn) out['--hs-on-warn'] = onTone(s.warn);
  if (s.danger && shellBgs.length) out['--hs-danger-mark'] = ringTone(s.danger, shellBgs);
  if (shellBgs.length) out['--hs-shell-accent-text'] = ringTone(s.accent, shellBgs, TEXT_MIN);
  return out;
}

/** Smallest alpha ≥ start (step .02) at which fg composited over every bg reaches min; 1 when even opaque fails. */
export function solveAlpha(fg, bgs, start, min = TEXT_MIN) {
  const ok = (a) => bgs.every((bg) => contrast(over([fg[0], fg[1], fg[2], a], bg), bg) >= min);
  for (let a = start; a < 1; a += 0.02) if (ok(a)) return Math.round(a * 100) / 100;
  return 1;
}

/** Smallest mix of tone toward `toward` (step .05) that reaches min on every bg; returns null when the tone passes. */
export function solveTone(tone, toward, bgs, min = TEXT_MIN) {
  const passes = (c) => bgs.every((bg) => contrast(c, bg) >= min);
  if (passes(tone)) return null;
  for (let t = 0.05; t < 1; t += 0.05) {
    const c = mix(tone, toward, t);
    if (passes(c)) return c;
  }
  return [toward[0], toward[1], toward[2], 1];
}

/**
 * Pure planning step (unit-tested): given resolved colours, returns the declarations to write.
 * `m` holds opaque colours (arrays) measured in the Stage 2 scope and on the sidebar.
 */
export function planTokens(m) {
  const ui = {};
  const nav = {};
  const textBgs = [m.page, m.surface, m.sheet, m.currentSurface, m.hoverSurface];
  const fg = m.fg;
  // Tones are darkened (light surfaces) or lightened (dark surfaces) toward black/white, which keeps their hue; mixing
  // toward the foreground would turn every tone into the text colour in low-contrast themes.
  const BLACK = [0, 0, 0, 1];
  const WHITE = [255, 255, 255, 1];
  const far = (bg) => (contrast(BLACK, bg) >= contrast(WHITE, bg) ? BLACK : WHITE);

  for (const [name, start] of [['--hs-text-2', 0.72], ['--hs-text-3', 0.62]]) {
    // text-2 also labels neutral badges and segment counts (fg at 10 % over the surface).
    // text-2 also labels neutral badges, segment items and their counts (fg tints over the surface/page).
    const bgs = name === '--hs-text-2' ? [...textBgs, m.neutralBadge, m.segTrack, m.segCount].filter(Boolean) : textBgs;
    const a = solveAlpha(fg, bgs, start);
    // A theme whose own foreground is under AA somewhere (anti-nous light: red text) gets a deeper shade of it.
    if (a >= 1) ui[name] = hex(solveTone(fg, far(m.surface), bgs) || fg);
    else if (a > start) ui[name] = `rgba(${rgbList(fg)}, ${a})`;
  }
  // Small monogram tiles carry their initials in the text colour on an accent tint (DESIGN §4.7).
  if (m.monoBg) {
    const mono = solveTone(fg, far(m.monoBg), [m.monoBg]);
    if (mono) ui['--hs-mono-text'] = hex(mono);
  }
  const phSearch = solveAlpha(fg, [m.searchBg], 0.5);
  const phInput = solveAlpha(fg, [m.inputBg, m.sheetInputBg], 0.45);
  ui['--hs-ph-search'] = `rgba(${rgbList(fg)}, ${phSearch})`;
  ui['--hs-ph-input'] = `rgba(${rgbList(fg)}, ${phInput})`;

  // Nine built-in themes (and custom ones) use the accent as their "ok" colour, so "Connected" / "Ready" read as the
  // accent (integ-matrix-a: midnight). Stage 2 status needs its own hue: a green, tuned like the other tones below.
  let okText = m.okText;
  let okBadge = m.okBadge;
  let okReplaced = false;
  const near = (a, b) => Boolean(a && b) && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 48;
  if (near(m.ok, m.accent)) {
    const green = luminance(m.surface) < 0.4 ? [76, 201, 140, 1] : [31, 138, 91, 1];
    ui['--hs-ok'] = hex(green);
    okText = green;
    okBadge = over([green[0], green[1], green[2], 0.16], m.surface);
    okReplaced = true;
  }
  const tones = [
    ['--hs-accent-text', m.accentText, [m.accentBadge, m.accentBadgeCurrent, m.currentPage, m.monoBg]],
    ['--hs-ok-text', okText, [okBadge]],
    ['--hs-warn-text', m.warnText, [m.warnBadge]],
    ['--hs-danger-text', m.dangerText, [m.dangerBadge]],
  ];
  for (const [name, tone, extra] of tones) {
    if (!tone) continue;
    const fixed = solveTone(tone, far(m.surface), [...textBgs, ...extra.filter(Boolean)]);
    if (fixed) ui[name] = hex(fixed);
    else if (name === '--hs-ok-text' && okReplaced) ui[name] = hex(tone);
  }
  if (m.focus) {
    const ring = solveTone(m.focus, far(m.surface), [m.page, m.surface], RING_MIN);
    if (ring) ui['--hs-focus'] = hex(ring);
  }

  // The page's one bold accent moment (DESIGN §5.4): a primary fill that melts into the page (midnight's near-black
  // primary on a near-black page) is replaced by the accent with whichever label colour reads on it.
  if (m.primaryBg && m.primaryFg && contrast(m.primaryBg, m.page) < 1.45 && m.accent) {
    const label = [fg, m.appBg, [0, 0, 0, 1], [255, 255, 255, 1]].reduce((best, c) => (contrast(c, m.accent) > contrast(best, m.accent) ? c : best));
    if (contrast(label, m.accent) >= TEXT_MIN && contrast(m.accent, m.page) >= 1.45) {
      ui['--hs-primary-bg'] = hex(m.accent);
      ui['--hs-primary-fg'] = hex(label);
      ui['--hs-tile-from'] = hex(m.accent);
      ui['--hs-tile-to'] = hex(mix(m.accent, m.page, 0.28));
      ui['--hs-tile-fg'] = hex(label);
    }
  }

  // Chart series 2 (System › Usage output tokens, DESIGN §4.21: accent mixed with ok, toward the text colour). Where
  // that lands within 1.6:1 of the accent in lightness, the two bars read as one: pick a mix toward the text or the
  // surface that separates them, still visible on the card.
  if (m.accent && m.ok) {
    const recipe = mix(mix(m.accent, okReplaced ? okText : m.ok, 0.5), fg, 0.38);
    if (contrast(recipe, m.accent) < 1.6) {
      let best = null;
      for (const toward of [fg, m.surface]) {
        for (const t of [0.45, 0.55, 0.65, 0.75]) {
          const c = mix(m.accent, toward, t);
          if (contrast(c, m.surface) < 1.5) continue;
          if (!best || contrast(c, m.accent) > contrast(best, m.accent)) best = c;
        }
      }
      if (best) ui['--hs-series-2'] = hex(best);
    }
  }

  // Sidebar nav: count pills are opaque (tone over the app background, shell.css) so the row's selection tint never
  // changes their contrast; the label colours are tuned against that pill.
  if (m.nav) {
    const n = m.nav;
    const navTones = [
      ['--hs-nav-accent-text', n.accentText, n.accentPill],
      ['--hs-nav-warn-text', n.warnText, n.warnPill],
      ['--hs-nav-count-text', n.countText, n.countPill],
    ];
    for (const [name, tone, pill] of navTones) {
      if (!tone || !pill) continue;
      const fixed = solveTone(tone, far(pill), [pill]);
      if (fixed) nav[name] = hex(fixed);
    }
    // The switch on top: its quiet labels stand on the track, the pressed one on the thumb.
    const sideBgs = [n.bg, n.currentBg, n.track].filter(Boolean);
    for (const [name, start] of [['--hs-nav-muted', 0.62], ['--hs-nav-text', 0.86]]) {
      const a = solveAlpha(n.fg, sideBgs, start);
      if (a >= 1) nav[name] = hex(solveTone(n.fg, far(n.bg), sideBgs) || n.fg);
      else if (a > start) nav[name] = `rgba(${rgbList(n.fg)}, ${a})`;
    }
    const on = n.thumb && solveTone(n.thumbText, far(n.thumb), [n.thumb]);
    if (on) nav['--hs-switch-on'] = hex(on);
    // The dots, on a row and on the switch; the amber one can also lie on the pressed label.
    const dots = m.signal || {};
    const under = [n.bg, n.track];
    for (const [name, tone, bgs] of [['accent', dots.accent, under], ['warn', dots.warn, [...under, n.thumb]], ['danger', dots.danger, under]]) {
      if (tone) nav[`--hs-nav-dot-${name}`] = ringTone(tone, bgs);
    }
  }
  // Stage 3 signal tokens (DESIGN-3 §3.1) on the window root: the composer and the sidebar sit outside the .hs-ui roots.
  const root = m.signal ? planSignal({ ...m.signal, page: m.page, surface: m.surface, navBg: m.nav?.bg, navCurrent: m.nav?.currentBg }) : {};
  // Content roots (pages, sheets, palettes, popovers) draw rings on the page and surfaces (DESIGN-3 §3.1 --hs-ring).
  if (m.signal?.accent) ui['--hs-ring'] = ringTone(m.signal.accent, [m.page, m.surface, m.sheet, m.currentSurface]);
  // s3-fix2 (matrix-a M2): the waiting dot's glyph and the danger mark measured where content roots draw them.
  if (m.warnFill) ui['--hs-on-warn'] = onTone(m.warnFill);
  if (m.dangerFill) ui['--hs-danger-mark'] = ringTone(m.dangerFill, [m.page, m.surface]);
  return { ui, nav, root };
}

export function cssFor(plan) {
  const block = (selector, decls) => {
    const entries = Object.entries(decls);
    if (!entries.length) return '';
    return `${selector} {\n${entries.map(([k, v]) => `  ${k}: ${v} !important;`).join('\n')}\n}\n`;
  };
  // s3-fix2 (matrix-b H1): in a custom theme the composer card, its pill and the drop card sit on paper like the .hs-ui
  // roots (shell.css re-derives their tokens from ink), so they get the same content tokens.
  return block('html.hs-studio .hs-ui', plan.ui)
    + block('html.hs-studio[data-hermes-theme^="custom:"] :is(.hs-cmp-card, .hs-cmp-notices-more, .hs-cmp-drop-card)', plan.ui)
    + block('html.hs-desktop #hsSidebar', plan.nav) + block('html.hs-desktop', plan.root || {});
}

/** DOM side: measures the live theme and keeps #hsContrastTokens current. */
export function installContrastTuner({ doc = globalThis.document, host, nav } = {}) {
  if (!doc?.documentElement) return { run() {}, dispose() {}, last: () => null };
  const root = doc.documentElement;
  let style = doc.getElementById(STYLE_ID);
  if (!style) {
    style = doc.createElement('style');
    style.id = STYLE_ID;
    doc.head.append(style);
  }
  let signature = '';
  let lastPlan = null;
  let timer = 0;
  const win = doc.defaultView || globalThis;
  const inputs = ['--hermes-fg', '--hermes-app-bg', '--hermes-accent', '--hermes-card-bg', '--hermes-menu-bg', '--hermes-ink',
    '--hermes-canvas', '--hermes-paper', '--hermes-warning', '--danger', '--ok', '--hermes-primary-bg', '--hermes-input-bg', '--hermes-control-bg'];
  const sig = () => {
    const cs = win.getComputedStyle(root);
    return [root.dataset.hermesTheme, root.dataset.hermesMode, root.dataset.hermesEffectiveMode, ...inputs.map((k) => cs.getPropertyValue(k).trim())].join('|');
  };

  function measure() {
    const hostEl = typeof host === 'function' ? host() : host;
    const navEl = typeof nav === 'function' ? nav() : nav;
    if (!hostEl) return null;
    const cs = (el) => win.getComputedStyle(el);
    const make = (parent, tag, cls, css) => {
      const el = doc.createElement(tag);
      if (cls) el.className = cls;
      if (css) el.style.cssText = css;
      parent.append(el);
      return el;
    };
    const col = (el, prop = 'color') => parseColor(cs(el)[prop]);
    const opaque = (c, under) => (c ? over(c, under) : under);
    const appProbe = make(doc.body, 'div', '', 'position:absolute;width:0;height:0;overflow:hidden;background:var(--hermes-app-bg)');
    const appBg = opaque(col(appProbe, 'backgroundColor'), [0, 0, 0, 1]);
    appProbe.remove();

    const probe = make(hostEl, 'div', 'hs-ui hs-k-frame', 'position:absolute;left:0;top:0;width:10px;height:10px;overflow:hidden;visibility:hidden;pointer-events:none');
    probe.setAttribute('aria-hidden', 'true');
    try {
      const page = opaque(col(hostEl, 'backgroundColor'), appBg);
      const token = (parent, name, prop = 'color') => make(parent, 'span', '', `${prop === 'color' ? 'color' : 'background-color'}:var(${name})`);
      const group = make(probe, 'div', 'hs-k-group-list');
      const surface = opaque(col(group, 'backgroundColor'), page);
      const sheetEl = make(probe, 'div', 'hs-k-sheet');
      const sheet = opaque(col(sheetEl, 'backgroundColor'), page);
      const fg = opaque(col(token(group, '--hs-text')), surface);
      const current = col(token(group, '--hs-current', 'bg'), 'backgroundColor');
      const hover = col(token(group, '--hs-hover', 'bg'), 'backgroundColor');
      const input = make(group, 'input', 'hs-k-input');
      const inputBg = opaque(col(input, 'backgroundColor'), surface);
      const sheetInput = make(sheetEl, 'input', 'hs-k-input');
      const sheetInputBg = opaque(col(sheetInput, 'backgroundColor'), sheet);
      const search = make(probe, 'label', 'hs-k-search');
      const searchBg = opaque(col(search, 'backgroundColor'), page);
      const tone = (name) => { const c = col(token(group, name)); return c ? over(c, surface) : null; };
      const badge = (kind) => { const b = make(group, 'span', `hs-k-badge is-${kind}`); return opaque(col(b, 'backgroundColor'), surface); };
      const focusRaw = col(token(group, '--hs-focus'));
      const m = {
        appBg, page, surface, sheet, fg, inputBg, sheetInputBg, searchBg,
        currentSurface: current ? over(current, surface) : surface,
        currentPage: current ? over(current, page) : page,
        hoverSurface: hover ? over(hover, surface) : surface,
        accent: tone('--hs-accent'),
        ok: tone('--hs-ok'),
        accentText: tone('--hs-accent-text'), okText: tone('--hs-ok-text'), warnText: tone('--hs-warn-text'), dangerText: tone('--hs-danger-text'),
        accentBadge: badge('accent'), okBadge: badge('ok'), warnBadge: badge('warn'), dangerBadge: badge('danger'),
        neutralBadge: badge('neutral'),
        // An accent badge on a selected row ("Active" in the Agents roster).
        accentBadgeCurrent: (() => {
          const row = make(group, 'div', '', 'background-color:var(--hs-current)');
          const b = make(row, 'span', 'hs-k-badge is-accent');
          return opaque(col(b, 'backgroundColor'), current ? over(current, surface) : surface);
        })(),
        ...(() => {
          const seg = make(probe, 'div', 'hs-k-seg');
          const item = make(seg, 'button', 'hs-k-seg-item is-selected');
          const count = make(item, 'span', 'hs-k-seg-count');
          const track = opaque(col(seg, 'backgroundColor'), page);
          const selected = opaque(col(item, 'backgroundColor'), track);
          return { segTrack: track, segCount: opaque(col(count, 'backgroundColor'), selected) };
        })(),
        monoBg: (() => { const el = make(group, 'span', 'hs-k-mono'); el.dataset.tone = '3'; return opaque(col(el, 'backgroundColor'), surface); })(),
        focus: focusRaw ? over(focusRaw, surface) : null,
        warnFill: (() => { const c = col(token(group, '--hs-warn', 'bg'), 'backgroundColor'); return c ? over(c, surface) : null; })(),
        dangerFill: (() => { const c = col(token(group, '--hs-danger', 'bg'), 'backgroundColor'); return c ? over(c, surface) : null; })(),
        primaryBg: tone('--hs-primary-bg') && opaque(col(token(group, '--hs-primary-bg', 'bg'), 'backgroundColor'), page),
        primaryFg: tone('--hs-primary-fg'),
      };
      // Stage 3 signal inputs: the theme's accent and ink as resolved colours (custom themes set them as inline vars).
      {
        const sigProbe = make(doc.body, 'span', '', 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;color:var(--hermes-accent);background-color:var(--hermes-ink)');
        // s3-fix2: the window root's warn and danger fills (the sidebar and chat column marks).
        const markProbe = make(doc.body, 'span', '', 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;color:var(--hs-warn);background-color:var(--hs-danger)');
        try {
          const accent = col(sigProbe);
          const ink = col(sigProbe, 'backgroundColor');
          const warn = col(markProbe);
          const danger = col(markProbe, 'backgroundColor');
          if (accent && accent[3] > 0) {
            m.signal = {
              theme: String(root.dataset.hermesTheme || ''),
              mode: String(root.dataset.hermesEffectiveMode || root.dataset.hermesMode || 'dark'),
              accent: over(accent, appBg),
              ink: ink && ink[3] > 0 ? over(ink, appBg) : null,
              warn: warn && warn[3] > 0 ? over(warn, appBg) : null,
              danger: danger && danger[3] > 0 ? over(danger, appBg) : null,
            };
          }
        } finally { sigProbe.remove(); markProbe.remove(); }
      }
      if (navEl) {
        const navProbe = make(navEl, 'span', '', 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden');
        navProbe.setAttribute('aria-hidden', 'true');
        try {
          // The sidebar is the app background over the window material; the material is close to the app background in
          // every theme, so the app background stands in for it (pills are opaque over it, see shell.css).
          const navFg = opaque(col(navProbe), appBg);
          const pill = (cls) => {
            const el = make(navProbe, 'span', `hs-nav-badge is-count ${cls}`);
            return { bg: opaque(col(el, 'backgroundColor'), appBg), fg: col(el) };
          };
          const acc = pill('is-accent');
          const warn = pill('is-warn');
          const plain = pill('');
          const cur = col(token(navProbe, '--hs-current', 'bg'), 'backgroundColor');
          const thumb = opaque(col(token(navProbe, '--hs-switch-thumb', 'bg'), 'backgroundColor'), appBg);
          m.nav = {
            fg: navFg, bg: appBg, currentBg: cur ? over(cur, appBg) : null,
            accentText: acc.fg && over(acc.fg, acc.bg), accentPill: acc.bg,
            warnText: warn.fg && over(warn.fg, warn.bg), warnPill: warn.bg,
            countText: plain.fg && over(plain.fg, plain.bg), countPill: plain.bg,
            track: opaque(col(token(navProbe, '--hs-switch-track', 'bg'), 'backgroundColor'), appBg),
            thumb, thumbText: opaque(col(token(navProbe, '--hs-switch-on')), thumb),
          };
        } finally { navProbe.remove(); }
      }
      return m;
    } finally {
      probe.remove();
    }
  }

  function run({ force = false } = {}) {
    clearTimeout(timer);
    timer = 0;
    const next = sig();
    if (!force && next === signature && lastPlan) return lastPlan;
    // Measure the plain CSS recipes, never our own previous output.
    style.disabled = true;
    let plan = null;
    try {
      const m = measure();
      if (m) plan = planTokens(m);
    } catch {
      plan = null;
    } finally {
      style.disabled = false;
    }
    if (!plan) return lastPlan;
    signature = next;
    lastPlan = plan;
    const text = cssFor(plan);
    if (style.textContent !== text) style.textContent = text;
    return plan;
  }

  const schedule = () => { if (!timer) timer = setTimeout(() => run(), 30); };
  const observer = typeof win.MutationObserver === 'function'
    ? new win.MutationObserver(schedule)
    : null;
  observer?.observe(root, { attributes: true, attributeFilter: ['data-hermes-theme', 'data-hermes-mode', 'data-hermes-effective-mode', 'style'] });
  win.addEventListener?.('hs:appearance', schedule);
  const scheme = win.matchMedia?.('(prefers-color-scheme: dark)');
  scheme?.addEventListener?.('change', schedule);
  return {
    run,
    last: () => lastPlan,
    dispose() {
      observer?.disconnect();
      win.removeEventListener?.('hs:appearance', schedule);
      scheme?.removeEventListener?.('change', schedule);
      clearTimeout(timer);
    },
  };
}
