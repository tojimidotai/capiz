// First-run setup: a welcome screen, then one screen with three cards (Agents,
// Chat, Code: lib/first-start.mjs) where the choice ends the setup. Language,
// theme and colour mode, font, response style and chat layout are a side
// branch of it: "Choose theme and font" goes there, and its last button comes
// back. It fills the whole window and continues the startup screen's world: its
// border (drawn as the setup's progress; Capiz's orbit frame in Capiz behind
// hs.studio.flags.orbitFrame, else the Meander),
// the logo small at the top, steps switching on like an old screen. A small
// fake conversation at the top of the side branch shows each pick at once.
// Every choice applies live through the callbacks (the same code paths the
// Settings controls use), so leaving the flow early keeps what was picked.
// DOM only through the host and document passed in; no storage here.

import { escapeHtml } from './common.mjs';
import { themePreviewForMode } from './appearance-themes.mjs';
import { fontFamilyPreview, normalizeFontProfile } from './appearance-preferences.mjs';
import { handleRadioCardKeydown, presentationCardsHtml, presentationOptionLabelKey } from './presentation-previews.mjs';
import {
  contrastRatio, createHeadTween, meanderGeometry, orbitCornersLit, orbitFrameEnabled, orbitFrameGeometry, orbitFramePointAt,
  prefersReducedMotion,
} from './startup-screen.mjs';
import { installDitherHover } from './dither-hover.mjs';
import { startCardHtml, startCards, startHtml, startLanguageHtml } from './first-start.mjs';

/** The side branch "Choose theme and font". */
export const ONBOARDING_STEPS = Object.freeze(['theme', 'font', 'style', 'layout']);

/**
 * How much of the border the setup has drawn: a sliver on the welcome, the share
 * of a step of the loop (one share kept back for the end), the whole loop once
 * setup finishes. There is one step on the way, the first screen, so the border
 * stands at one half there and in the side branch.
 */
export function onboardingFrameFraction({ exiting = false, welcoming = false, stepIndex = 0, stepCount = ONBOARDING_STEPS.length } = {}) {
  if (exiting) return 1;
  if (welcoming) return 0.04;
  const count = Math.max(1, Math.floor(Number(stepCount) || 0));
  const index = Math.max(0, Math.min(count - 1, Math.floor(Number(stepIndex) || 0)));
  return (index + 1) / (count + 1);
}

// Unmodified pixelarticons glyphs (tests/pixel-icons.test.mjs checks them).
export const ONBOARDING_ICONS = Object.freeze({
  light: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="sun"><path d="M13 22h-2v-3h2v3Zm-6-3H5v-2h2v2Zm12 0h-2v-2h2v2Zm-4-2H9v-2h6v2Zm-6-2H7V9h2v6Zm8 0h-2V9h2v6ZM5 13H2v-2h3v2Zm17 0h-3v-2h3v2Zm-7-4H9V7h6v2ZM7 7H5V5h2v2Zm12 0h-2V5h2v2Zm-6-2h-2V2h2v3Z"/></svg>',
  dark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="moon"><path d="M18 22H8v-2h10v2ZM8 20H6v-2h2v2Zm12 0h-2v-2h2v2ZM6 18H4v-2h2v2Zm16 0h-2v-4h-2v-2h2v-2h2v8ZM4 16H2V6h2v10Zm14 0h-6v-2h6v2Zm-6-2h-2v-2h2v2Zm-2-2H8V6h2v6ZM6 6H4V4h2v2Zm8-2h-2v2h-2V4H6V2h8v2Z"/></svg>',
  system: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="monitor"><path d="M4 2h16v2H4zm0 14h16v2H4zM2 4h2v12H2zm18 0h2v12h-2zm-9 14h2v2h-2zm-3 2h8v2H8z"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="arrow-left"><path d="M20 11v2H4v-2zM8 13v2H6v-2zm2 2v2H8v-2zm2 2v2h-2v-2zm-4-6V9H6v2z"/><path d="M10 15V7H8v8zm2 2V5h-2v12z"/></svg>',
  next: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="arrow-right"><path d="M4 11v2h16v-2zm12 2v2h2v-2zm-2 2v2h2v-2zm-2 2v2h2v-2zm4-6V9h2v2z"/><path d="M14 15V7h2v8zm-2 2V5h2v12z"/></svg>',
  done: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-icon="check"><path d="M10 18H8v-2h2v2Zm-2-2H6v-2h2v2Zm4-2v2h-2v-2h2Zm-6 0H4v-2h2v2Zm8 0h-2v-2h2v2Zm2-2h-2v-2h2v2Zm2-2h-2V8h2v2Zm2-2h-2V6h2v2Z"/></svg>',
});

export const ONBOARDING_COLOR_MODES = Object.freeze([
  { value: 'light', label: 'settings.mode.light' },
  { value: 'dark', label: 'settings.mode.dark' },
  { value: 'system', label: 'settings.mode.system' },
]);

// Every font Settings offers except an installed local font, which needs a
// typed family name; the Capiz pair first. (Capiz: replaces the
// extension's 'signature' and 'collapse' faces, which are not bundled.)
export const ONBOARDING_FONTS = Object.freeze([
  { value: 'studio', label: 'appearance.font_studio' },
  { value: 'system-sans', label: 'appearance.font_system_sans' },
  { value: 'high-legibility', label: 'appearance.font_high_legibility' },
  { value: 'space-grotesk', label: 'appearance.font_space_grotesk' },
  { value: 'ibm-plex-sans', label: 'appearance.font_ibm_plex' },
  { value: 'source-sans-3', label: 'appearance.font_source_sans' },
  { value: 'outfit', label: 'appearance.font_outfit' },
  { value: 'montserrat', label: 'appearance.font_montserrat' },
  { value: 'mono', label: 'appearance.font_monospace' },
  { value: 'georgia', label: 'appearance.font_georgia' },
  { value: 'libre-baskerville', label: 'appearance.font_libre_baskerville' },
  { value: 'fraunces', label: 'appearance.font_fraunces' },
  { value: 'playfair-display', label: 'appearance.font_playfair' },
  { value: 'cinzel', label: 'appearance.font_cinzel' },
  { value: 'garamond', label: 'appearance.font_garamond' },
  { value: 'palatino', label: 'appearance.font_palatino' },
  { value: 'times-new-roman', label: 'appearance.font_times' },
  { value: 'cambria', label: 'appearance.font_cambria' },
  { value: 'calibri', label: 'appearance.font_calibri' },
  { value: 'trebuchet', label: 'appearance.font_trebuchet' },
]);

export function responseStyleLabelKey(style) {
  return presentationOptionLabelKey('style', style);
}

export function messageLayoutLabelKey(layout) {
  return presentationOptionLabelKey('layout', layout);
}

// The reply in the preview, as each response style would draw it. Vivid UI
// carries a static Adaptive UI block, so the real renderer draws a real card.
export function onboardingPreviewReply(style, t = (key) => key) {
  const points = [t('onboarding.preview.point_1'), t('onboarding.preview.point_2'), t('onboarding.preview.point_3')];
  if (style === 'plain') return `${t('onboarding.preview.lead')}\n\n${points.map((point, index) => `${index + 1}. ${point}`).join('\n')}`;
  if (style === 'vivid') {
    const envelope = {
      schema: 'hermes.adaptive-ui',
      version: 1,
      blocks: [{ id: 'onboarding-chart', type: 'chart', title: t('onboarding.preview.chart'), kind: 'bar', labels: ['Q1', 'Q2', 'Q3', 'Q4'], series: [{ name: t('onboarding.preview.chart'), values: [3.1, 2.4, 1.8, 1.2] }] }],
    };
    return `${t('onboarding.preview.lead')}\n\n\`\`\`hermes-ui\n${JSON.stringify(envelope)}\n\`\`\``;
  }
  return `**${t('onboarding.preview.lead')}**\n\n${points.map((point) => `- ${point}`).join('\n')}`;
}

function themeCard(theme, selected, mode) {
  const p = themePreviewForMode(theme, mode);
  const style = `--preview-bg:${p.bg};--preview-panel:${p.panel};--preview-text:${p.text};--preview-muted:${p.muted};--preview-accent:${p.accent};`;
  return `
    <button class="theme-card${selected ? ' selected' : ''}" type="button" data-onboarding-theme="${escapeHtml(theme.value)}" data-radio-key="${escapeHtml(`theme:${theme.value}`)}" role="radio" aria-checked="${selected}" tabindex="${selected ? 0 : -1}" aria-label="${escapeHtml(theme.name)}" title="${escapeHtml(`${theme.name}: ${theme.description || ''}`)}" style="${escapeHtml(style)}">
      <span class="theme-preview" aria-hidden="true"><span></span><span></span><span></span></span>
      <span class="theme-card-copy"><strong>${escapeHtml(theme.name)}</strong></span>
      <span class="theme-check" aria-hidden="true"></span>
    </button>`;
}

const SWIPE_DISTANCE = 56;

export function createOnboardingFlow({
  host,
  themes = [],
  // The supported locales ({ id, nativeName, direction }) from the locale
  // registry, the same list Settings > Language shows.
  languages = [],
  fonts = ONBOARDING_FONTS,
  translate = (key) => key,
  getState = () => ({}),
  renderReply = (style, text) => `<p>${escapeHtml(text)}</p>`,
  roleLabels = { user: 'You', assistant: 'Hermes' },
  // Called with the step's name just before setup leaves it (Next, Back or
  // finishing), so a suggestion that was never picked can be kept. The welcome
  // counts too when "Get started" leaves it, not when it is skipped.
  onLeaveStep = () => {},
  onSelectTheme = () => {},
  onSelectMode = () => {},
  onSelectFont = () => {},
  onSelectStyle = () => {},
  onSelectLayout = () => {},
  // A card or "Look around first" on the first screen ('agents', 'chat', 'code',
  // 'look'), with the card as it was drawn. Setup finishes with it, unless the
  // answer is false.
  onChoose = () => true,
  onPickLanguage = () => {},
  onFinish = () => {},
  onReveal = () => {},
  onExited = () => {},
  reducedMotion = () => Boolean(host?.ownerDocument?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
  wait = (ms) => new Promise((resolve) => (host?.ownerDocument?.defaultView || globalThis).setTimeout(resolve, ms)),
} = {}) {
  const doc = host?.ownerDocument;
  const steps = ONBOARDING_STEPS;
  let stepIndex = -1; // -1: the first screen; from 0 on: the side branch
  let open = false;
  let exiting = false;
  // The welcome screen before the first screen; Back never returns to it.
  let welcoming = false;
  let parts = null;
  let previewKey = '';
  // What the first screen shows now, by part, so that only what changed is drawn
  // again: a click never loses its button to news about a download.
  const drawn = new Map();
  let cards = [];
  let said = '';
  let frameSize = '';
  let frameParts = null;
  // The language the static shell (Skip, the nav's label) was last drawn in.
  let shellLocale = '';
  const t = (key, values) => translate(key, values);
  const view = () => doc?.defaultView || globalThis;
  const stepNow = () => (welcoming ? 'welcome' : steps[stepIndex] || 'start');

  function shellHtml() {
    return `
      <svg class="startup-meander onboarding-meander onboarding-frame" aria-hidden="true"></svg>
      <header class="onboarding-top">
        <span class="onboarding-logo" role="img" aria-label="${escapeHtml(t('manifest.extension_name'))}"></span>
        <div class="onboarding-head">
          <span class="onboarding-count"></span>
          <button type="button" class="onboarding-skip secondary" data-onboarding-skip>${escapeHtml(t('onboarding.skip'))}</button>
        </div>
      </header>
      <div class="onboarding-preview" aria-hidden="true"></div>
      <div class="onboarding-stage" role="group" aria-labelledby="onboardingStepTitle"></div>
      <nav class="onboarding-nav" aria-label="${escapeHtml(t('onboarding.aria'))}">
        <button type="button" class="onboarding-nav-button" data-onboarding-back></button>
        <span class="onboarding-progress" aria-hidden="true"></span>
        <button type="button" class="onboarding-nav-button onboarding-nav-next" data-onboarding-next></button>
      </nav>
      <p class="onboarding-announce sr-only" aria-live="polite"></p>
      <i class="onboarding-probe" hidden></i>`;
  }

  // The welcome reads before any language is chosen: in the one the browser
  // suggests, with the English words beneath, and a row of "Welcome" in a few
  // scripts as decoration (hidden from screen readers; the heading says it).
  function welcomeView(state) {
    const welcome = state.welcome || {};
    const copy = welcome.copy || {};
    const english = welcome.english || {};
    const locale = copy.locale || state.language?.selected || 'en';
    const known = languages.find((entry) => entry.id === locale);
    return {
      lang: locale,
      dir: known?.direction === 'rtl' ? 'rtl' : 'ltr',
      title: copy.title || t('onboarding.welcome.title'),
      body: copy.body || t('onboarding.welcome.body'),
      start: copy.start || t('onboarding.welcome.start'),
      skip: copy.skip || t('onboarding.welcome.skip'),
      showEnglish: locale !== 'en' && Boolean(english.title),
      english,
      greetings: Array.isArray(welcome.greetings) ? welcome.greetings : [],
    };
  }

  function welcomeHtml(state) {
    const view = welcomeView(state);
    const sub = (text) => (view.showEnglish && text ? `<small class="onboarding-welcome-english" lang="en" dir="ltr">${escapeHtml(text)}</small>` : '');
    const greetings = view.greetings.map((entry) => `<span lang="${escapeHtml(entry.lang)}" dir="${entry.dir === 'rtl' ? 'rtl' : 'ltr'}">${escapeHtml(entry.text)}</span>`).join('');
    return `
      <div class="onboarding-welcome">
        ${greetings ? `<p class="onboarding-welcome-greetings" aria-hidden="true">${greetings}</p>` : ''}
        <h2 class="onboarding-title" id="onboardingStepTitle" tabindex="-1" lang="${escapeHtml(view.lang)}" dir="${view.dir}">${escapeHtml(view.title)}</h2>
        ${view.showEnglish ? `<p class="onboarding-title-english" lang="en" dir="ltr">${escapeHtml(view.english.title)}</p>` : ''}
        <p class="onboarding-body" lang="${escapeHtml(view.lang)}" dir="${view.dir}">${escapeHtml(view.body)}</p>
        ${view.showEnglish && view.english.body ? `<p class="onboarding-body onboarding-body-english" lang="en" dir="ltr">${escapeHtml(view.english.body)}</p>` : ''}
        <div class="onboarding-welcome-actions">
          <button type="button" class="onboarding-welcome-start" data-onboarding-start lang="${escapeHtml(view.lang)}" dir="${view.dir}"><span>${escapeHtml(view.start)}</span>${sub(view.english.start)}</button>
          <button type="button" class="secondary onboarding-welcome-skip" data-onboarding-skip-setup lang="${escapeHtml(view.lang)}" dir="${view.dir}"><span>${escapeHtml(view.skip)}</span>${sub(view.english.skip)}</button>
        </div>
      </div>`;
  }

  function stepBody(step, state) {
    if (step === 'theme') {
      const mode = state.resolvedMode === 'light' ? 'light' : 'dark';
      const modes = ONBOARDING_COLOR_MODES.map((option) => {
        const selected = option.value === (state.colorMode || 'dark');
        return `<button class="mode-choice${selected ? ' selected' : ''}" type="button" role="radio" aria-checked="${selected}" tabindex="${selected ? 0 : -1}" data-onboarding-mode="${option.value}" data-radio-key="mode:${option.value}">${ONBOARDING_ICONS[option.value]}<span>${escapeHtml(t(option.label))}</span></button>`;
      }).join('');
      const cards = themes.map((theme) => themeCard(theme, theme.value === state.theme, mode)).join('');
      return `
        <div class="segmented-control mode-switch onboarding-mode" role="radiogroup" aria-label="${escapeHtml(t('ui.color.mode.588a2981'))}">${modes}</div>
        <div class="theme-grid onboarding-theme-grid" role="radiogroup" aria-label="${escapeHtml(t('onboarding.theme.title'))}" data-preview-mode="${mode}">${cards}</div>`;
    }
    if (step === 'font') {
      const cards = fonts.map((font) => {
        const selected = font.value === normalizeFontProfile(state.fontProfile || 'studio');
        const family = fontFamilyPreview(font.value);
        return `<button class="onboarding-font-card${selected ? ' selected' : ''}" type="button" role="radio" aria-checked="${selected}" tabindex="${selected ? 0 : -1}" data-onboarding-font="${escapeHtml(font.value)}" data-radio-key="font:${escapeHtml(font.value)}" style="${escapeHtml(`--onboarding-font:${family}`)}"><span class="onboarding-font-sample" aria-hidden="true">Aa</span><span class="onboarding-font-name">${escapeHtml(t(font.label))}</span><span class="presentation-card-check" aria-hidden="true"></span></button>`;
      }).join('');
      return `<div class="onboarding-font-grid" role="radiogroup" aria-label="${escapeHtml(t('onboarding.font.title'))}">${cards}</div>`;
    }
    // The same visual cards Settings shows, so setup and Settings match.
    if (step === 'style') {
      const cards = presentationCardsHtml('style', { selected: state.responseStyle, attribute: 'data-onboarding-style', translate: t });
      return `<div class="presentation-choices onboarding-options" role="radiogroup" aria-label="${escapeHtml(t('onboarding.style.title'))}">${cards}</div>`;
    }
    if (step === 'layout') {
      const cards = presentationCardsHtml('layout', { selected: state.messageLayout, attribute: 'data-onboarding-layout', translate: t });
      return `<div class="presentation-choices onboarding-options" role="radiogroup" aria-label="${escapeHtml(t('onboarding.layout.title'))}">${cards}</div>`;
    }
    return '';
  }

  function previewHtml(state) {
    const style = state.responseStyle || 'rich';
    const reply = renderReply(style, onboardingPreviewReply(style, t));
    return `
      <div class="onboarding-preview-thread">
        <div class="message-row" data-role="user"><article class="message user"><div class="message-role">${escapeHtml(roleLabels.user)}</div><div class="message-content"><p>${escapeHtml(t('onboarding.preview.user'))}</p></div></article></div>
        <div class="message-row" data-role="assistant"><article class="message assistant"><div class="message-role">${escapeHtml(roleLabels.assistant)}</div><div class="message-content">${reply}</div></article></div>
      </div>`;
  }

  // Replays a CSS animation by toggling its class.
  function replay(node, className) {
    if (!node || reducedMotion()) return;
    node.classList.remove(className);
    void node.offsetWidth;
    node.classList.add(className);
  }

  function renderPreview(state, { force = false } = {}) {
    if (!parts) return;
    const key = JSON.stringify([state.theme, state.resolvedMode, state.fontProfile, state.responseStyle, state.messageLayout, state.language?.current || '']);
    if (!force && key === previewKey) return;
    const repaint = previewKey && key !== previewKey;
    previewKey = key;
    parts.preview.innerHTML = previewHtml(state);
    parts.preview.dataset.style = state.responseStyle || 'rich';
    if (repaint) replay(parts.preview, 'is-repainting');
  }

  function renderMeta(step) {
    host.dataset.step = step;
    if (stepIndex < 0 || welcoming) {
      parts.progress.innerHTML = '';
      parts.count.textContent = '';
      return;
    }
    const total = steps.length;
    parts.progress.innerHTML = steps.map((_, index) => `<i class="${index === stepIndex ? 'active' : ''}${index < stepIndex ? ' done' : ''}"></i>`).join('');
    parts.count.textContent = t('onboarding.step_count', { current: stepIndex + 1, total });
  }

  // Back and Next are icon buttons set into the border, named for screen
  // readers and labelled on hover and focus. The last step goes back to the
  // first screen with a check.
  function setNavButton(button, label, icon) {
    button.setAttribute('aria-label', label);
    button.dataset.tip = label;
    if (button.dataset.icon !== icon) {
      button.innerHTML = ONBOARDING_ICONS[icon];
      button.dataset.icon = icon;
    }
  }

  function renderNav() {
    // The welcome and the first screen have their own buttons; Back, Next, Skip and the count belong to the side branch.
    const branch = !welcoming && stepIndex >= 0;
    parts.nav.hidden = !branch;
    parts.skip.hidden = !branch;
    parts.count.hidden = !branch;
    if (!branch) return;
    const last = stepIndex === steps.length - 1;
    setNavButton(parts.back, t('onboarding.back'), 'back');
    setNavButton(parts.next, t(last ? 'ui.done' : 'onboarding.next'), last ? 'done' : 'next');
    parts.next.classList.toggle('is-finish', last);
  }

  // The first screen: its frame is drawn once, and each part again when it reads differently.
  function renderStart(state) {
    const start = state.start || {};
    const put = (key, node, html, className) => {
      if (className !== undefined) node.className = className;
      if (drawn.get(key) === html) return;
      drawn.set(key, html);
      node.innerHTML = html;
    };
    const frame = startHtml(t);
    if (drawn.get('frame') !== frame) drawn.clear();
    put('frame', parts.stage, frame);
    cards = startCards(start, t);
    for (const card of cards) {
      put(card.id, parts.stage.querySelector(`[data-first-card="${card.id}"]`), startCardHtml(card, t), `first-start-card hs-ui${card.main ? ' is-main' : ''}`);
      if (card.id !== 'agents') continue;
      const news = card.busy || card.failed ? card.need : '';
      if (news && news !== said) parts.announce.textContent = news;
      said = news;
    }
    const current = state.language?.current || 'en';
    const name = languages.find((entry) => entry.id === current)?.nativeName || current;
    put('language', parts.stage.querySelector('[data-first="language"]'), startLanguageHtml({ name, lang: current }, t));
  }

  function renderStage(step, state) {
    if (welcoming) {
      parts.stage.dataset.step = 'welcome';
      parts.stage.innerHTML = welcomeHtml(state);
      return;
    }
    const sameStep = parts.stage.dataset.step === step;
    parts.stage.dataset.step = step;
    if (step === 'start') {
      if (!sameStep) drawn.clear();
      renderStart(state);
      return;
    }
    // The same step drawn again (a pick) keeps its place in a long list.
    const scrolled = sameStep ? parts.stage.scrollTop : 0;
    parts.stage.innerHTML = `
      <h2 class="onboarding-title" id="onboardingStepTitle" tabindex="-1">${escapeHtml(t(`onboarding.${step}.title`))}</h2>
      <p class="onboarding-body">${escapeHtml(t(`onboarding.${step}.body`))}</p>
      ${stepBody(step, state)}`;
    if (scrolled) parts.stage.scrollTop = scrolled;
  }

  function focusKey() {
    const active = doc?.activeElement;
    if (!active || !host.contains(active)) return null;
    if (active.dataset?.radioKey) return { radio: active.dataset.radioKey };
    if (active.dataset?.first) return { selector: `[data-first="${active.dataset.first}"]` };
    for (const attribute of ['data-onboarding-next', 'data-onboarding-back', 'data-onboarding-skip', 'data-onboarding-start', 'data-onboarding-skip-setup']) {
      if (active.hasAttribute?.(attribute)) return { selector: `[${attribute}]` };
    }
    return null;
  }

  function restoreFocus(key) {
    if (!key) return;
    const target = key.radio
      ? [...host.querySelectorAll('[data-radio-key]')].find((node) => node.dataset.radioKey === key.radio)
      : host.querySelector(key.selector);
    if (target && !target.disabled && !target.closest?.('[hidden]')) {
      target.focus?.({ preventScroll: true });
      return;
    }
    // The control that had the keyboard went away: the keys must not leave this
    // dialog, or they stop reaching its own Tab trap.
    host.querySelector('.onboarding-title')?.focus?.({ preventScroll: true });
  }

  // Like the startup screen: a pale accent (several light palettes) would
  // draw a near-invisible border and Next tile, so fall back to the text
  // colour when it lacks contrast against the field.
  let paletteKey = '';
  function tuneContrast() {
    const css = view().getComputedStyle?.bind(view());
    if (!css || !parts) return;
    const html = doc.documentElement;
    const key = `${html.dataset.hermesTheme}|${html.dataset.hermesMode}|${html.getAttribute('style') || ''}`;
    if (key === paletteKey) return;
    paletteKey = key;
    host.style.removeProperty('--startup-line');
    host.style.removeProperty('--startup-line-rgb');
    const probe = parts.probe;
    const colorOf = (value) => { probe.style.color = value; return css(probe).color; };
    const ratio = contrastRatio(colorOf('var(--startup-line)'), colorOf('var(--startup-bg)'));
    if (ratio < 3) {
      host.style.setProperty('--startup-line', 'var(--startup-fg)');
      host.style.setProperty('--startup-line-rgb', 'var(--startup-fg-rgb)');
    }
    host.classList.toggle('startup-quiet-accent', ratio < 4.5);
  }

  // The border: Capiz's orbit frame (inset 6, radius 14, the same rule, line,
  // corner rings and moon as the startup screen) or, off Capiz or with the
  // flag off, the Meander. Read per build, so a reopened setup follows the flag.
  function buildFrame() {
    const svg = parts?.meander;
    const width = Math.round(host.clientWidth || 0);
    const height = Math.round(host.clientHeight || 0);
    if (!svg || width < 120 || height < 160) return;
    const orbit = orbitFrameEnabled();
    const key = `${orbit ? 'orbit' : 'meander'}|${width}x${height}`;
    if (key !== frameSize || !frameParts) {
      frameSize = key;
      const ns = 'http://www.w3.org/2000/svg';
      const make = (tag, attrs) => {
        const el = doc.createElementNS(ns, tag);
        for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
        svg.append(el);
        return el;
      };
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      svg.textContent = '';
      host.classList.toggle('has-orbit-frame', orbit);
      if (orbit) {
        const geometry = orbitFrameGeometry(width, height, { inset: 6, radius: 14 });
        svg.setAttribute('class', 'startup-orbit-frame onboarding-frame');
        make('path', { class: 'startup-orbit-rule', d: geometry.d });
        const line = make('path', { class: 'startup-orbit-line', d: geometry.d });
        line.style.strokeDasharray = `${geometry.total.toFixed(1)} ${geometry.total.toFixed(1)}`;
        const corners = geometry.corners.map(({ x, y }) => make('circle', { class: 'startup-orbit-corner', cx: x, cy: y, r: 3 }));
        const start = orbitFramePointAt(geometry, 0);
        const moon = make('circle', { class: 'startup-orbit-moon', cx: start.x, cy: start.y, r: 2.5 });
        const place = (fraction) => {
          const point = orbitFramePointAt(geometry, fraction);
          moon.setAttribute('cx', point.x.toFixed(1));
          moon.setAttribute('cy', point.y.toFixed(1));
        };
        frameParts = {
          line, total: geometry.total, corners, lit: (fraction) => orbitCornersLit(geometry, fraction),
          head: createHeadTween({ view: view(), place, duration: 600 }), fresh: true,
        };
      } else {
        const geometry = meanderGeometry(width, height, { inset: 6, cell: 1.6, unitWidth: 16 });
        svg.setAttribute('class', 'startup-meander onboarding-meander onboarding-frame');
        make('path', { class: 'startup-meander-ghost', d: geometry.d });
        const line = make('path', { class: 'startup-meander-line', d: geometry.d });
        line.style.strokeDasharray = `${geometry.total.toFixed(1)} ${geometry.total.toFixed(1)}`;
        frameParts = { line, total: geometry.total, corners: [], lit: () => [], head: null, fresh: true };
      }
    }
    paintFrame();
  }

  // The border is the setup's progress: one half on the first screen (the side
  // branch does not move it), and the whole loop once setup is done.
  function paintFrame(fraction = onboardingFrameFraction({ exiting, welcoming, stepCount: 1 })) {
    if (!frameParts) return;
    frameParts.line.style.strokeDashoffset = (frameParts.total * (1 - fraction)).toFixed(1);
    const lit = frameParts.lit(fraction);
    frameParts.corners.forEach((el, i) => el.classList.toggle('is-lit', Boolean(lit[i])));
    frameParts.head?.to(fraction, frameParts.fresh || prefersReducedMotion(doc));
    frameParts.fresh = false;
  }

  function render() {
    if (!host) return;
    if (!open) {
      if (!exiting) {
        host.hidden = true;
        host.classList.remove('is-entering');
        host.innerHTML = '';
        parts = null;
        paletteKey = '';
        frameParts = null;
        frameSize = '';
        previewKey = '';
        drawn.clear();
        said = '';
      }
      return;
    }
    host.hidden = false;
    const state = getState() || {};
    const keep = focusKey();
    // A new language rewords the shell in place: Skip, the nav's name and the
    // logo's label were drawn once, in the old language. The stage keeps its
    // node, so a scrolled list stays where it is.
    const localeKey = String(state.language?.current || '');
    if (parts && localeKey !== shellLocale) {
      parts.logo.setAttribute('aria-label', t('manifest.extension_name'));
      parts.skip.textContent = t('onboarding.skip');
      parts.nav.setAttribute('aria-label', t('onboarding.aria'));
    }
    shellLocale = localeKey;
    if (!parts) {
      host.innerHTML = shellHtml();
      parts = {
        meander: host.querySelector('.onboarding-frame'),
        logo: host.querySelector('.onboarding-logo'),
        progress: host.querySelector('.onboarding-progress'),
        count: host.querySelector('.onboarding-count'),
        preview: host.querySelector('.onboarding-preview'),
        stage: host.querySelector('.onboarding-stage'),
        nav: host.querySelector('.onboarding-nav'),
        back: host.querySelector('[data-onboarding-back]'),
        next: host.querySelector('[data-onboarding-next]'),
        skip: host.querySelector('[data-onboarding-skip]'),
        announce: host.querySelector('.onboarding-announce'),
        probe: host.querySelector('.onboarding-probe'),
      };
    }
    const step = stepNow();
    renderMeta(step);
    renderStage(step, state);
    renderNav();
    renderPreview(state);
    restoreFocus(keep);
    tuneContrast();
    buildFrame();
  }

  function announce() {
    if (!parts) return;
    if (welcoming) {
      parts.announce.textContent = welcomeView(getState() || {}).title;
      return;
    }
    const title = t(`onboarding.${stepNow()}.title`);
    parts.announce.textContent = stepIndex < 0 ? title : `${t('onboarding.step_count', { current: stepIndex + 1, total: steps.length })}: ${title}`;
  }

  function focusTitle() {
    // The welcome puts the keyboard on its one primary action.
    if (welcoming) {
      host?.querySelector('[data-onboarding-start]')?.focus({ preventScroll: true });
      return;
    }
    host?.querySelector('.onboarding-title')?.focus({ preventScroll: true });
  }

  function turned(direction) {
    render();
    if (parts) {
      parts.stage.dataset.direction = direction;
      replay(parts.stage, 'is-switching');
    }
    announce();
    focusTitle();
  }

  // "Get started" takes the language the welcome was drawn in: the next screen
  // speaks it too, and has a button to change it.
  function startFromWelcome() {
    if (!welcoming) return;
    onLeaveStep('welcome');
    welcoming = false;
    turned('next');
  }

  // Through the side branch. Before its first step and after its last one is the first screen.
  function go(index) {
    const next = index >= steps.length ? -1 : Math.max(-1, index);
    if (next === stepIndex) return;
    const direction = index > stepIndex ? 'next' : 'back';
    const opener = stepIndex >= 0 && next < 0;
    onLeaveStep(stepNow());
    stepIndex = next;
    turned(direction);
    // Back where the branch began: the keyboard is on the button that opened it.
    if (opener) host.querySelector('[data-first="style"]')?.focus({ preventScroll: true });
  }

  // From the logo's place on the startup screen to its small place at the top.
  function flyLogo(origin) {
    const logo = parts?.logo;
    if (!origin || !logo?.animate || reducedMotion()) return;
    const target = logo.getBoundingClientRect();
    if (!target.width || !origin.width) return;
    const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
    const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
    const scale = origin.width / target.width;
    logo.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
      { transform: 'none' },
    ], { duration: 720, easing: 'cubic-bezier(0.3, 0.7, 0.2, 1)' });
  }

  // The way out: the border closes its loop, then the whole screen dithers
  // away while the panel's own chrome comes in underneath (onReveal).
  async function finish(reason) {
    if (!open || exiting) return;
    // The language of the welcome is only the browser's suggestion, and skipping
    // from there accepts nothing: it leaves the panel's language alone.
    if (!welcoming) onLeaveStep(stepNow());
    welcoming = false;
    open = false;
    exiting = true;
    host.classList.add('is-finishing');
    paintFrame(1);
    onFinish({ reason });
    const still = reducedMotion();
    if (!still) await wait(560);
    host.classList.add('is-exiting');
    onReveal({ reason });
    await wait(still ? 220 : 720);
    exiting = false;
    host.classList.remove('is-finishing', 'is-exiting');
    render();
    onExited({ reason });
  }

  function choose(select, value) {
    select(value);
    render();
  }

  // Hover and keyboard focus on the setup's buttons: a fine dither fill that
  // tears a little and settles into the button's static hover state.
  if (host) {
    installDitherHover(host, {
      selector: '.onboarding-welcome-start, .onboarding-welcome-skip, .onboarding-skip',
      quietSelector: '.onboarding-welcome-skip, .onboarding-skip',
    });
  }

  host?.addEventListener('click', (event) => {
    const target = event.target?.closest?.('button');
    if (!open || exiting || !target || !host.contains(target)) return;
    const data = target.dataset;
    if (target.hasAttribute('data-onboarding-start')) return startFromWelcome();
    if (target.hasAttribute('data-onboarding-skip-setup')) return void finish('skip');
    if (data.onboardingTheme) return choose(onSelectTheme, data.onboardingTheme);
    if (data.onboardingMode) return choose(onSelectMode, data.onboardingMode);
    if (data.onboardingFont) return choose(onSelectFont, data.onboardingFont);
    if (data.onboardingStyle) return choose(onSelectStyle, data.onboardingStyle);
    if (data.onboardingLayout) return choose(onSelectLayout, data.onboardingLayout);
    if (target.hasAttribute('data-onboarding-back')) return go(stepIndex - 1);
    if (target.hasAttribute('data-onboarding-skip')) return go(steps.length);
    if (target.hasAttribute('data-onboarding-next')) return go(stepIndex + 1);
    if (target.getAttribute('aria-disabled') === 'true') return undefined;
    if (data.first === 'style') return go(0);
    if (data.first === 'language') return onPickLanguage(target);
    if (data.first && onChoose(data.first, cards.find((card) => card.id === data.first)) !== false) return void finish(data.first);
    return undefined;
  });

  const isRtl = () => {
    const direction = host?.closest?.('[dir]')?.getAttribute('dir') || host?.ownerDocument?.documentElement?.getAttribute('dir') || '';
    return direction.toLowerCase() === 'rtl';
  };

  // Radio groups keep their arrow keys; elsewhere in the side branch Left and
  // Right turn the page. On the first screen nothing but a button decides. Tab
  // stays inside the screen while it is up.
  host?.addEventListener('keydown', (event) => {
    if (!open || exiting) return;
    if (handleRadioCardKeydown(event, host)) return;
    const target = event.target;
    // Escape closes nothing here.
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || '') || target?.isContentEditable;
    if (!typing && !welcoming && stepIndex >= 0 && (event.key === 'ArrowRight' || event.key === 'ArrowLeft') && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      // The arrow that points toward the Next button: Right in left-to-right text, Left in right-to-left.
      const forwardKey = isRtl() ? 'ArrowLeft' : 'ArrowRight';
      go(stepIndex + (event.key === forwardKey ? 1 : -1));
      return;
    }
    if (event.key === 'Tab') {
      const focusable = [...host.querySelectorAll('button:not([disabled])')].filter((node) => node.tabIndex >= 0 && !node.closest('[hidden]') && node.checkVisibility?.({ checkVisibilityCSS: true }) !== false);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (target === first || !host.contains(target))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && target === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  // A horizontal swipe turns the page of the side branch; vertical movement scrolls as usual.
  let swipe = null;
  host?.addEventListener('pointerdown', (event) => {
    swipe = open && !exiting && event.isPrimary !== false ? { x: event.clientX, y: event.clientY } : null;
  });
  host?.addEventListener('pointerup', (event) => {
    if (!swipe) return;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    swipe = null;
    if (welcoming || stepIndex < 0 || Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    // Dragging toward the start of the line goes forward: left in LTR, right in RTL.
    go(stepIndex + ((isRtl() ? dx > 0 : dx < 0) ? 1 : -1));
  });
  host?.addEventListener('pointercancel', () => { swipe = null; });

  const ResizeObserverCtor = view().ResizeObserver;
  if (host && typeof ResizeObserverCtor === 'function') {
    new ResizeObserverCtor(() => { if (open || exiting) buildFrame(); }).observe(host);
  }

  return {
    get isOpen() { return open; },
    get isExiting() { return exiting; },
    get step() { return stepNow(); },
    get welcoming() { return welcoming; },
    get steps() { return [...steps]; },
    open({ origin = null, welcome = false } = {}) {
      stepIndex = -1;
      welcoming = Boolean(welcome);
      open = true;
      exiting = false;
      render();
      replay(host, 'is-entering');
      flyLogo(origin);
      announce();
      focusTitle();
      },
    close() {
      open = false;
      exiting = false;
      render();
    },
    finish,
    render,
  };
}
