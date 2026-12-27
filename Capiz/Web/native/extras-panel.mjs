// Capiz (Stage 3, N2): Settings › Desktop (EXTRAS §E1.4, §E2.7, §E3.4, §E4.7, §E5.6, §E6.7; DESIGN-3 §9.7).
//
// One pane for the Mac extras, built like native/gateway-panel.mjs and loaded by native/boot.mjs. It shows the native
// record `hs.native.extras.v1` (read with `extras.get`) and changes it only through `extras.set {patch}`: native code
// validates every field, asks for the native confirm before "Keep running in the background", and refuses changes
// that show more (previews, chat names, photo details) unless they follow a click. The page never decides.
//
// - Groups: Quick ask · When you close the window · Notifications · Screen capture and drag and drop.
// - Change… opens the native shortcut recorder (`extras.recordShortcut`); Try it opens the quick-ask panel
//   (`quickask.open`); Show banners… / Open System Settings use `notify.request` / `notify.openSystemSettings`.
// - The pane is `data-settings-live` (changes apply at once; the Settings Save button is not for them).
// - Native command `extras-changed {state}` re-reads the record and fires the window event `hs:extras-changed`.
// - Text is set with textContent only; no markup is built from data (static S8).
//
// Pure helpers are exported for node tests; the DOM part runs only in the app.

import { pageStrings } from '../studio/i18n.mjs';
import STRINGS from './extras-strings.mjs';

export const PANE = 'desktop';
const t = pageStrings('extras', STRINGS);
const SVG_NS = 'http://www.w3.org/2000/svg';

// ---------- pure helpers ----------

export const NOTIFY_KINDS = Object.freeze([
  ['replies', 'notifyReplies'],
  ['prompts', 'notifyPrompts'],
  ['results', 'notifyResults'],
  ['kanban', 'notifyKanban'],
  ['system', 'notifySystem'],
]);

export const CLOSE_MODES = Object.freeze(['quit', 'menubar', 'background']);

/** A one-field patch for `extras.set` (`group.field` = value). */
export function patchFor(group, field, value) {
  return { [group]: { [field]: value } };
}

/** The delivery row: which line and which button, from `runtime.notify.authorization`. */
export function deliveryOf(authorization) {
  switch (authorization) {
    case 'authorized': return { line: 'deliveryOn', action: '' };
    case 'denied': return { line: 'deliveryOff', action: 'settings' };
    case 'dev': return { line: 'deliveryDev', action: 'banners' };
    default: return { line: 'deliveryQuiet', action: 'banners' };
  }
}

/** The shortcut note under the shortcut row: a conflict, a warning from native, or nothing. */
export function shortcutNoteOf(hotkey) {
  if (!hotkey || typeof hotkey !== 'object') return '';
  if (hotkey.enabled === false) return '';
  if (hotkey.conflict === 'app') return t('shortcutConflict', { display: String(hotkey.display || '') });
  return typeof hotkey.warning === 'string' ? hotkey.warning.slice(0, 200) : '';
}

/** The settings and runtime parts of an ExtrasState, with safe defaults for anything missing. */
export function viewOf(state) {
  const s = state && typeof state === 'object' && state.settings && typeof state.settings === 'object' ? state.settings : {};
  const r = state && typeof state === 'object' && state.runtime && typeof state.runtime === 'object' ? state.runtime : {};
  const q = s.quickAsk || {};
  const l = s.lifetime || {};
  const n = s.notifications || {};
  const c = s.capture || {};
  const d = s.drop || {};
  const est = (r.lifetime && r.lifetime.estimates) || {};
  return {
    quickAsk: { enabled: q.enabled !== false, agent: typeof q.agent === 'string' ? q.agent : '' },
    hotkey: {
      display: (r.hotkey && typeof r.hotkey.display === 'string') ? r.hotkey.display : '⌃⇧Space',
      spoken: (r.hotkey && typeof r.hotkey.spoken === 'string') ? r.hotkey.spoken : 'Control-Shift-Space',
      note: shortcutNoteOf(r.hotkey),
    },
    onClose: CLOSE_MODES.includes(l.onClose) ? l.onClose : 'quit',
    menuBarIcon: l.menuBarIcon !== false,
    menuChatNames: l.menuChatNames !== false,
    estimates: { menubar: Number(est.menubar) || 40, background: Number(est.background) || 350 },
    notify: Object.fromEntries([...NOTIFY_KINDS.map(([k]) => [k, n[k] !== false]), ['quickAsk', n.quickAsk !== false]]),
    preview: ['short', 'chat', 'none'].includes(n.preview) ? n.preview : 'short',
    sound: n.sound !== false,
    dockBadge: ['needs-you', 'needs-you-and-inbox', 'off'].includes(n.dockBadge) ? n.dockBadge : 'needs-you',
    mutedUntil: Number.isFinite(Number(n.mutedUntil)) ? Number(n.mutedUntil) : 0,
    delivery: deliveryOf(r.notify && r.notify.authorization),
    captureKeep: c.keep === '7d' ? '7d' : 'until-sent',
    captureStored: Math.max(0, Math.min(9999, Number(r.capture && r.capture.stored) || 0)),
    captureAvailable: Boolean(r.capture && r.capture.available),
    stripPhotoDetails: d.stripPhotoDetails !== false,
    dev: state && state.dev === true,
  };
}

/** "14:05" or "Tue 08:00" for the paused line. */
export function pausedTime(ms, now = Date.now()) {
  const date = new Date(ms);
  const sameDay = new Date(now).toDateString() === date.toDateString();
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return sameDay ? time : `${date.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

// ---------- DOM ----------

function nativeCall(op, args = {}) {
  const native = globalThis.HSNative;
  if (!native || typeof native.call !== 'function') return Promise.reject(new Error('native bridge unavailable'));
  return native.call(op, args);
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = String(value);
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children) if (child) node.appendChild(child);
  return node;
}

/** Capiz's own 16 px "desktop" glyph (a screen with a small floating panel), drawn with DOM calls. */
function desktopIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'currentColor', 'aria-hidden': 'true', 'data-icon': 'desktop' })) svg.setAttribute(k, v);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M2 4h20v2H2zm0 2h2v10H2zm18 0h2v10h-2zM2 16h20v2H2zm8 2h4v2h-4zm-3 2h10v2H7zM7 8h10v2H7zm0 2h2v2H7zm8 0h2v2h-2zm-8 2h10v2H7z');
  svg.appendChild(path);
  return svg;
}

function backIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'currentColor', 'aria-hidden': 'true', 'data-icon': 'arrow-left' })) svg.setAttribute(k, v);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M20 11v2H4v-2zM8 13v2H6v-2zm2 2v2H8v-2zm2 2v2h-2v-2zm-4-6V9H6v2zm2-2V7H8v2zm2-2V5h-2v2z');
  svg.appendChild(path);
  return svg;
}

function toggle(id, title, hint, data) {
  const input = el('input', { id, class: 'settings-switch-input', type: 'checkbox', ...data });
  return {
    input,
    node: el('label', { class: 'settings-toggle-card', for: id }, [
      el('span', { class: 'settings-toggle-copy' }, [el('strong', { text: title }), hint ? el('small', { text: hint }) : null]),
      input,
      el('span', { class: 'settings-switch', 'aria-hidden': 'true' }),
    ]),
  };
}

function select(id, label, options, data) {
  const control = el('select', { id, 'aria-label': label, ...data });
  for (const [value, text] of options) control.appendChild(el('option', { value, text }));
  return {
    control,
    node: el('label', { class: 'hs-extras-field', for: id }, [el('span', { class: 'hs-extras-field-label', text: label }), control]),
  };
}

function section(id, title, children) {
  return el('section', { class: 'settings-section hs-extras-section', 'aria-labelledby': id }, [
    el('div', { class: 'settings-section-head' }, [el('div', {}, [el('h3', { id, text: title })])]),
    ...children,
  ]);
}

function row(...children) {
  const node = el('div', { class: 'hs-extras-row' }, children);
  node.style.display = 'flex';
  node.style.alignItems = 'center';
  node.style.gap = '8px';
  node.style.flexWrap = 'wrap';
  return node;
}

const ui = {};
let current = null;
let busy = false;

function buildCard() {
  return el('button', { type: 'button', class: 'settings-category-card', 'data-settings-category': PANE, 'aria-describedby': 'settingsCategorySummary-desktop', id: 'hsExtrasCategory' }, [
    el('span', { class: 'settings-category-icon' }, [desktopIcon()]),
    el('span', { class: 'settings-category-copy' }, [
      el('strong', { text: t('paneTitle') }),
      el('small', { id: 'settingsCategorySummary-desktop', text: t('paneSummary') }),
    ]),
    el('span', { class: 'settings-category-edited', hidden: true, text: t('edited') }),
  ]);
}

function buildPane() {
  const back = el('button', { type: 'button', class: 'settings-pane-back', 'data-settings-back': true, 'aria-label': t('back'), title: t('back') }, [backIcon()]);
  const bar = el('div', { class: 'settings-pane-bar' }, [
    back,
    el('div', { class: 'settings-pane-heading' }, [
      el('span', { class: 'settings-pane-crumb', 'aria-hidden': 'true', text: t('crumb') }),
      el('h3', { id: 'settingsPaneTitle-desktop', class: 'settings-pane-title', tabindex: '-1', text: t('paneTitle') }),
    ]),
    el('span', { class: 'settings-pane-flags' }, [el('span', { class: 'settings-pane-saved', role: 'status', 'aria-live': 'polite', hidden: true })]),
  ]);

  // Quick ask
  const enabled = toggle('hsExtrasQuickAsk', t('quickAskEnabled'), t('quickAskEnabledHint'), { 'data-extras': 'quickAsk.enabled' });
  ui.quickAskEnabled = enabled.input;
  ui.shortcutChip = el('kbd', { class: 'hs-extras-shortcut', id: 'hsExtrasShortcut' });
  ui.shortcutChange = el('button', { type: 'button', class: 'secondary', 'data-extras-action': 'record', text: t('shortcutChange') });
  ui.shortcutReset = el('button', { type: 'button', class: 'secondary', 'data-extras-action': 'reset', text: t('shortcutReset') });
  ui.shortcutNote = el('p', { class: 'hint', id: 'hsExtrasShortcutNote', role: 'status', 'aria-live': 'polite' });
  const agent = select('hsExtrasAgent', t('askAgent'), [['', t('askAgentDefault')]], { 'data-extras': 'quickAsk.agent' });
  ui.agent = agent.control;
  const quickNotify = toggle('hsExtrasNotifyQuickAsk', t('quickAskNotify'), '', { 'data-extras': 'notifications.quickAsk' });
  ui.notifyQuickAsk = quickNotify.input;
  ui.tryIt = el('button', { type: 'button', class: 'secondary', 'data-extras-action': 'try', text: t('tryIt') });
  const quick = section('hsExtrasQuickTitle', t('quickAskTitle'), [
    enabled.node,
    row(el('span', { class: 'hs-extras-field-label', text: t('shortcut') }), ui.shortcutChip, ui.shortcutChange, ui.shortcutReset),
    ui.shortcutNote,
    agent.node,
    quickNotify.node,
    row(ui.tryIt),
    el('p', { class: 'hint', text: t('quickAskFootnote') }),
  ]);

  // When you close the window
  const grid = el('div', { class: 'settings-choice-grid' });
  ui.closeRadios = {};
  ui.closeHints = {};
  for (const mode of CLOSE_MODES) {
    const key = mode === 'quit' ? 'closeQuit' : mode === 'menubar' ? 'closeMenubar' : 'closeBackground';
    const input = el('input', { type: 'radio', name: 'hsExtrasOnClose', value: mode, id: `hsExtrasOnClose-${mode}` });
    const hint = el('small', {});
    ui.closeRadios[mode] = input;
    ui.closeHints[mode] = hint;
    grid.appendChild(el('label', { class: 'settings-choice-card', for: `hsExtrasOnClose-${mode}` }, [
      input,
      el('span', { class: 'settings-choice-copy' }, [el('strong', { text: t(key) }), hint]),
      el('span', { class: 'settings-choice-mark', 'aria-hidden': 'true' }),
    ]));
  }
  const legend = el('legend', { text: t('closeTitle') });
  legend.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap';
  const fieldset = el('fieldset', { class: 'settings-choice-group', id: 'hsExtrasOnClose' }, [legend, grid]);
  const icon = toggle('hsExtrasMenuBarIcon', t('menuBarIcon'), '', { 'data-extras': 'lifetime.menuBarIcon' });
  const names = toggle('hsExtrasMenuChatNames', t('menuChatNames'), t('menuChatNamesHint'), { 'data-extras': 'lifetime.menuChatNames' });
  ui.menuBarIcon = icon.input;
  ui.menuChatNames = names.input;
  ui.closeNote = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite', id: 'hsExtrasCloseNote' });
  const close = section('hsExtrasCloseTitle', t('closeTitle'), [fieldset, ui.closeNote, icon.node, names.node]);

  // Notifications
  ui.deliveryLine = el('small', { id: 'hsExtrasDelivery' });
  ui.deliveryButton = el('button', { type: 'button', class: 'secondary', 'data-extras-action': 'delivery' });
  const delivery = row(el('span', { class: 'settings-toggle-copy' }, [el('strong', { text: t('delivery') }), ui.deliveryLine]), ui.deliveryButton);
  ui.notify = {};
  const kinds = NOTIFY_KINDS.map(([kind, key]) => {
    const item = toggle(`hsExtrasNotify-${kind}`, t(key), '', { 'data-extras': `notifications.${kind}` });
    ui.notify[kind] = item.input;
    return item.node;
  });
  const preview = select('hsExtrasPreview', t('preview'), [['short', t('previewShort')], ['chat', t('previewChat')], ['none', t('previewNone')]], { 'data-extras': 'notifications.preview' });
  ui.preview = preview.control;
  const sound = toggle('hsExtrasSound', t('sound'), '', { 'data-extras': 'notifications.sound' });
  ui.sound = sound.input;
  const badge = select('hsExtrasDockBadge', t('dockBadge'), [['needs-you', t('dockBadgeNeedsYou')], ['needs-you-and-inbox', t('dockBadgeNeedsYouAndInbox')], ['off', t('dockBadgeOff')]], { 'data-extras': 'notifications.dockBadge' });
  ui.dockBadge = badge.control;
  ui.pausedLine = el('span', { id: 'hsExtrasPaused' });
  ui.resume = el('button', { type: 'button', class: 'secondary', 'data-extras-action': 'resume', text: t('resume') });
  ui.pausedRow = row(ui.pausedLine, ui.resume);
  const notify = section('hsExtrasNotifyTitle', t('notifyTitle'), [
    delivery, ...kinds, preview.node, sound.node, badge.node, ui.pausedRow,
    el('p', { class: 'hint', text: t('notifyFootnote') }),
  ]);

  // Screen capture and drag and drop
  const keep = select('hsExtrasCaptureKeep', t('captureKeep'), [['until-sent', t('captureKeepUntilSent')], ['7d', t('captureKeep7d')]], { 'data-extras': 'capture.keep' });
  ui.captureKeep = keep.control;
  ui.captureLine = el('span', {});
  ui.captureDelete = el('button', { type: 'button', class: 'secondary', 'data-extras-action': 'clear-captures', text: t('captureDeleteButton') });
  const strip = toggle('hsExtrasStripPhoto', t('stripPhotoDetails'), '', { 'data-extras': 'drop.stripPhotoDetails' });
  ui.stripPhoto = strip.input;
  const capture = section('hsExtrasCaptureTitle', t('captureTitle'), [
    keep.node, row(ui.captureLine, ui.captureDelete), strip.node, el('p', { class: 'hint', text: t('captureFootnote') }),
  ]);

  ui.note = el('p', { class: 'hint', role: 'status', 'aria-live': 'polite', id: 'hsExtrasNote' });
  const pane = el('section', {
    id: 'settingsPane-desktop', class: 'settings-pane hs-extras-pane', 'data-settings-pane': PANE, 'data-settings-live': true,
    'aria-labelledby': 'settingsPaneTitle-desktop', hidden: true,
  }, [bar, ui.note, quick, close, notify, capture]);
  pane.addEventListener('change', onChange);
  pane.addEventListener('click', onClick);
  return pane;
}

function setNote(text, target = ui.note) {
  if (target) target.textContent = text || '';
}

function render(state) {
  if (!state || typeof state !== 'object' || !ui.quickAskEnabled) return;
  current = state;
  const v = viewOf(state);
  ui.quickAskEnabled.checked = v.quickAsk.enabled;
  ui.shortcutChip.textContent = v.quickAsk.enabled ? v.hotkey.display : t('shortcutOff');
  ui.shortcutChip.setAttribute('aria-label', t('shortcutSpoken', { spoken: v.hotkey.spoken }));
  ui.shortcutChange.disabled = !v.quickAsk.enabled;
  ui.shortcutReset.disabled = !v.quickAsk.enabled;
  ui.tryIt.disabled = false;
  setNote(v.hotkey.note, ui.shortcutNote);
  fillAgents(v.quickAsk.agent);
  ui.notifyQuickAsk.checked = v.notify.quickAsk;
  for (const mode of CLOSE_MODES) ui.closeRadios[mode].checked = v.onClose === mode;
  ui.closeHints.quit.textContent = t('closeQuitHint');
  ui.closeHints.menubar.textContent = t('closeMenubarHint', { mb: v.estimates.menubar });
  ui.closeHints.background.textContent = t('closeBackgroundHint', { mb: v.estimates.background });
  ui.menuBarIcon.checked = v.menuBarIcon;
  ui.menuChatNames.checked = v.menuChatNames;
  ui.deliveryLine.textContent = t(v.delivery.line);
  ui.deliveryButton.hidden = !v.delivery.action;
  ui.deliveryButton.textContent = v.delivery.action === 'settings' ? t('openSystemSettings') : t('showBanners');
  ui.deliveryButton.dataset.delivery = v.delivery.action;
  for (const [kind] of NOTIFY_KINDS) ui.notify[kind].checked = v.notify[kind];
  ui.preview.value = v.preview;
  ui.sound.checked = v.sound;
  ui.dockBadge.value = v.dockBadge;
  const paused = v.mutedUntil > Date.now();
  ui.pausedRow.hidden = !paused;
  ui.pausedLine.textContent = paused ? t('pausedUntil', { time: pausedTime(v.mutedUntil) }) : '';
  ui.captureKeep.value = v.captureKeep;
  ui.captureLine.textContent = v.captureStored > 0 ? t('captureDelete', { count: v.captureStored }) : t('captureDeleteNone');
  ui.captureDelete.disabled = !(v.captureAvailable && v.captureStored > 0);
  ui.stripPhoto.checked = v.stripPhotoDetails;
}

let agentNames = null;
function fillAgents(selected) {
  const names = Array.isArray(agentNames) ? agentNames : [];
  const control = ui.agent;
  const wanted = [['', t('askAgentDefault')], ...names.map((a) => [a.profile, a.title])];
  if (selected && !names.some((a) => a.profile === selected)) wanted.push([selected, selected]);
  const same = control.options.length === wanted.length && wanted.every(([value, text], i) => control.options[i].value === value && control.options[i].textContent === text);
  if (!same) {
    control.replaceChildren(...wanted.map(([value, text]) => el('option', { value, text })));
  }
  control.value = selected || '';
}

async function loadAgents() {
  const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 48);
  try {
    const team = globalThis.__hsApp?.getTeam?.();
    const list = Array.isArray(team?.agents) ? team.agents : null;
    if (list) {
      agentNames = list.filter((a) => typeof a?.profile === 'string').slice(0, 32).map((a) => ({ profile: a.profile, title: clean(a.title || a.profile) || a.profile }));
      return;
    }
  } catch { /* chat-core hooks not ready */ }
  try {
    const id = await nativeCall('gateway.identify');
    const profiles = Array.isArray(id?.profiles) ? id.profiles : [];
    agentNames = profiles.filter((p) => typeof p === 'string').slice(0, 32).map((p) => ({ profile: p, title: clean(p) }));
  } catch { agentNames = []; }
}

async function load() {
  try {
    await loadAgents();
    render(await nativeCall('extras.get'));
    setNote('');
  } catch {
    setNote(t('unavailable'));
  }
}

async function apply(patch, { revertNote } = {}) {
  if (busy) return;
  busy = true;
  try {
    const state = await nativeCall('extras.set', { patch });
    render(state);
    if (state && state.declined) setNote(revertNote || t('notSaved'));
    else setNote('');
    announce(state);
  } catch {
    render(current);
    setNote(t('notSaved'));
  } finally {
    busy = false;
  }
}

function announce(state) {
  if (!state || state.declined) return;
  try { globalThis.dispatchEvent(new CustomEvent('hs:extras-changed', { detail: { state } })); } catch { /* no window events */ }
}

function onChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.name === 'hsExtrasOnClose') {
    void apply(patchFor('lifetime', 'onClose', target.value), { revertNote: t('closeDeclined') }).then(() => {
      if (current && viewOf(current).onClose !== target.value) setNote(t('closeDeclined'), ui.closeNote);
      else setNote('', ui.closeNote);
    });
    return;
  }
  const path = target.dataset.extras;
  if (!path) return;
  const [group, field] = path.split('.');
  const value = target.type === 'checkbox' ? target.checked : target.value;
  void apply(patchFor(group, field, value));
}

async function onClick(event) {
  const button = event.target.closest?.('[data-extras-action]');
  if (!button || button.disabled) return;
  event.preventDefault();
  const action = button.dataset.extrasAction;
  try {
    if (action === 'record') {
      const result = await nativeCall('extras.recordShortcut');
      if (result && typeof result === 'object' && result.shortcut) await apply(patchFor('quickAsk', 'shortcut', result.shortcut));
      else setNote(t('shortcutNotChanged'), ui.shortcutNote);
    } else if (action === 'reset') {
      await apply(patchFor('quickAsk', 'shortcut', { keyCode: 49, key: 'Space', modifiers: ['control', 'shift'] }));
    } else if (action === 'try') {
      await nativeCall('quickask.open', {});
    } else if (action === 'delivery') {
      if (button.dataset.delivery === 'settings') await nativeCall('notify.openSystemSettings');
      else await nativeCall('notify.request');
      render(await nativeCall('extras.get'));
    } else if (action === 'resume') {
      await apply(patchFor('notifications', 'mutedUntil', 0));
    } else if (action === 'clear-captures') {
      await nativeCall('capture.clearAll');
      render(await nativeCall('extras.get'));
    }
  } catch {
    setNote(t('notSaved'));
  }
}

/** Shows the Desktop pane (the Settings router knows only its own panes until the integrator adds this one). */
function showPane() {
  const form = document.getElementById('settingsForm');
  const pane = document.getElementById('settingsPane-desktop');
  if (!form || !pane) return;
  const home = document.getElementById('settingsCategoryHome');
  const wide = document.getElementById('settingsDialog');
  for (const node of form.querySelectorAll('[data-settings-pane]')) node.hidden = node !== pane;
  const release = form.querySelector('.release-settings');
  if (release) release.hidden = true;
  // On wide windows the category list stays as the left column (native/layout.mjs); otherwise it hides.
  if (home) home.hidden = true;
  if (wide) wide.dataset.settingsView = PANE;
  void load();
  document.getElementById('settingsPaneTitle-desktop')?.focus({ preventScroll: true });
}

function install() {
  const form = document.getElementById('settingsForm');
  const grid = document.querySelector('.settings-category-grid');
  if (!form || !grid || document.getElementById('settingsPane-desktop')) return Boolean(document.getElementById('settingsPane-desktop'));
  const card = buildCard();
  const aboutCard = grid.querySelector('[data-settings-category="about"]');
  grid.insertBefore(card, aboutCard || null);
  const pane = buildPane();
  const aboutPane = document.getElementById('settingsPane-about');
  if (aboutPane && aboutPane.parentNode === form) form.insertBefore(pane, aboutPane);
  else form.appendChild(pane);
  // Chat-core's category handler runs after this one (it sits on the form) and would show the home for a pane it
  // doesn't list yet: show the Desktop pane after it.
  card.addEventListener('click', () => setTimeout(showPane, 0));
  globalThis.Capiz?.on?.('open-settings', (payload) => {
    if (payload && payload.pane === PANE) setTimeout(showPane, 0);
  });
  globalThis.Capiz?.on?.('extras-changed', () => {
    void nativeCall('extras.get').then((state) => { render(state); announce(state); }).catch(() => undefined);
  });
  void load();
  return true;
}

if (typeof document !== 'undefined' && globalThis.HSNative) {
  try {
    if (!install()) {
      const retry = () => { try { install(); } catch (error) { console.warn('Capiz: Desktop settings pane failed', error); } };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', retry, { once: true });
      else setTimeout(retry, 500);
    }
  } catch (error) {
    console.warn('Capiz: Desktop settings pane failed', error);
  }
}

export const __test = { viewOf, deliveryOf, shortcutNoteOf, patchFor, pausedTime };
