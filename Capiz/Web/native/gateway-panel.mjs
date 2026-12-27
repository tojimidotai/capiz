// Capiz: native "Hermes on this Mac" card for the Settings pane of the same name.
//
// In Capiz the connection is always the local gateway listener, found through the control
// socket and authenticated by the native layer with one-use tickets. The extension's connection
// form (saved connections, Local/Cloud/Remote cards, Gateway URL, API key, Hermes Web address,
// token storage, agent port scan) does not apply and is hidden by native/chat-only.css; this card
// takes its place: status, address, version, served profiles, and Reconnect / Start Hermes.
//
// Stage 2: the pane (the extension's "Connections" category) is renamed "Hermes on this Mac", since
// the new Connections page (apps, chat apps, MCP servers) owns that name, and the card gains
// "Open System page" (shown only while the page shell is loaded).
//
// Loaded by native/boot.mjs. Everything is wrapped so it can never break the page.

import * as i18n from '../lib/i18n.mjs';
// Security round 7 (sec-fix7, rck6-1): the risky-request setting the approval card reads (same module instance).
import { setApprovalPolicy } from '../lib/approval-policy.mjs';

const CARD_ID = 'hsGatewayCard';
// Locale keys (merged into lib/locales/en.mjs by the integrator); the English fallbacks below are used until then.
const PANE_LABEL_KEY = 'studio.settings.gatewayPane';
const PANE_LABEL_FALLBACK = 'Hermes on this Mac';
const OPEN_SYSTEM_KEY = 'studio.settings.openSystemPage';
const OPEN_SYSTEM_FALLBACK = 'Open System page';

function nativeCall(op, args = {}) {
  const native = globalThis.HSNative;
  if (!native || typeof native.call !== 'function') return Promise.reject(new Error('native bridge unavailable'));
  return native.call(op, args);
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'text') node.textContent = value;
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child) node.appendChild(child);
  return node;
}

let busy = false;
let lastMessage = '';

/** Translated text for a locale key, or the English fallback while the key is not in the catalog yet. */
function label(key, fallback) {
  try {
    const text = typeof i18n.t === 'function' ? i18n.t(key) : '';
    if (text && text !== key) return text;
  } catch { /* i18n not ready */ }
  return fallback;
}

// The category in the Settings list and the pane heading. A [data-i18n] node is rewritten by sidepanel's localize(),
// so the attribute names the new key only once the catalog has it (until then it would print the key itself).
function applyPaneLabel() {
  const text = label(PANE_LABEL_KEY, PANE_LABEL_FALLBACK);
  const known = label(PANE_LABEL_KEY, '') !== '';
  const nodes = [
    document.querySelector('[data-settings-category="connections"] .settings-category-copy strong'),
    document.getElementById('settingsPaneTitle-connections'),
  ];
  for (const node of nodes) {
    if (!node) continue;
    if (known) node.setAttribute('data-i18n', PANE_LABEL_KEY);
    else node.removeAttribute('data-i18n');
    node.dataset.hsLabel = PANE_LABEL_KEY;
    if (node.textContent !== text) node.textContent = text;
  }
  const system = document.querySelector(`#${CARD_ID} [data-hs-action="system"]`);
  if (system) system.textContent = label(OPEN_SYSTEM_KEY, OPEN_SYSTEM_FALLBACK);
}

/** True when the Stage 2 page shell (studio/shell.mjs) is loaded, so the System page can open. */
function pagesAvailable() {
  return document.documentElement.dataset.hsShell === 'ready' || typeof globalThis.__hsStudio?.go === 'function';
}

async function openSystemPage() {
  // Settings is a sheet above the page host: close it first so the page shows.
  document.getElementById('closeSettingsButton')?.click();
  try {
    const shell = await import('../studio/shell.mjs');
    if (typeof shell?.router?.go === 'function') {
      await shell.router.go('system');
      return;
    }
  } catch { /* the shell is missing or failed to load */ }
  try {
    if (typeof globalThis.__hsStudio?.go === 'function') await globalThis.__hsStudio.go('system');
  } catch (error) {
    console.warn('Capiz gateway panel: the System page could not be opened', error);
  }
}

function stateCopy(state) {
  switch (state) {
    case 'ready': return { label: 'Connected to Hermes on this Mac', tone: 'ok' };
    case 'draining': return { label: 'Hermes is restarting…', tone: 'warn' };
    case 'stopped': return { label: "Hermes isn't running", tone: 'off' };
    case 'starting': return { label: 'Starting Hermes…', tone: 'warn' };
    default: return { label: "Can't reach Hermes", tone: 'off' };
  }
}

function buildCard() {
  const card = el('div', { id: CARD_ID, class: 'hs-gateway-card', role: 'group', 'aria-labelledby': 'hsGatewayCardTitle' });
  const head = el('div', { class: 'hs-gateway-head' }, [
    el('span', { class: 'hs-gateway-dot', 'aria-hidden': 'true' }),
    el('div', { class: 'hs-gateway-titles' }, [
      el('strong', { id: 'hsGatewayCardTitle', class: 'hs-gateway-title', text: 'Checking Hermes…' }),
      el('small', { class: 'hs-gateway-sub', text: 'Capiz finds the Hermes gateway on this Mac automatically. No address or API key is needed.' }),
    ]),
  ]);
  const facts = el('dl', { class: 'hs-gateway-facts' });
  const actions = el('div', { class: 'hs-gateway-actions' }, [
    el('button', { type: 'button', class: 'secondary', 'data-hs-action': 'reconnect', text: 'Reconnect' }),
    el('button', { type: 'button', 'data-hs-action': 'start', text: 'Start Hermes', hidden: '' }),
    el('button', { type: 'button', class: 'secondary', 'data-hs-action': 'system', text: label(OPEN_SYSTEM_KEY, OPEN_SYSTEM_FALLBACK), hidden: '' }),
  ]);
  const message = el('p', { class: 'hint hs-gateway-message', role: 'status', 'aria-live': 'polite' });
  card.append(head, facts, actions, message);
  card.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-hs-action]') : null;
    if (!button || busy) return;
    if (button.dataset.hsAction === 'reconnect') void reconnect();
    if (button.dataset.hsAction === 'start') void start();
    if (button.dataset.hsAction === 'system') void openSystemPage();
  });
  return card;
}

function ensureCard() {
  const section = document.querySelector('#settingsPane-connections .connection-settings');
  if (!section) return null;
  let card = document.getElementById(CARD_ID);
  if (!card) {
    card = buildCard();
    const head = section.querySelector('.settings-section-head');
    // The section's subtitle offered a choice of connection; in Capiz there is none.
    const subtitle = head ? head.querySelector('p') : null;
    if (subtitle) {
      subtitle.removeAttribute('data-i18n');
      subtitle.textContent = 'Capiz uses the Hermes gateway running on this Mac.';
    }
    if (head && head.nextSibling) section.insertBefore(card, head.nextSibling);
    else section.appendChild(card);
  }
  return card;
}

// ---------- Security card (security round: sec-web-8 blocked attempts, GPT-Live WebRTC opt-in) ----------
// sec-fix7 (rck6-1): also "Offer “Always” for commands Hermes marks as risky" (off by default; turning it on needs a
// native confirmation; stored natively, read back through security.status).
// sec-fix3 (rck2-2): the page never sees the counts or the events (they told page script which refusals happened, e.g.
// whether a path exists); "Show blocked attempts…" asks native code to show them in a sheet.
const SECURITY_CARD_ID = 'hsSecurityCard';
let securityMessage = '';

function buildSecurityCard() {
  const card = el('div', { id: SECURITY_CARD_ID, class: 'hs-gateway-card hs-security-card', role: 'group', 'aria-labelledby': 'hsSecurityCardTitle' });
  card.append(
    el('div', { class: 'hs-gateway-head' }, [
      el('div', { class: 'hs-gateway-titles' }, [
        el('strong', { id: 'hsSecurityCardTitle', class: 'hs-gateway-title', text: 'Network protection' }),
        el('small', { class: 'hs-gateway-sub', text: 'Capiz never listens on the network and only talks to the Hermes gateway on this Mac and a short list of public sites. Blocked attempts are counted and written to its log; the list opens in a separate window.' }),
      ]),
    ]),
    el('dl', { class: 'hs-gateway-facts hs-security-facts' }),
    el('div', { class: 'hs-gateway-actions' }, [
      el('button', { type: 'button', class: 'secondary', 'data-hs-security': 'show-log', text: 'Show blocked attempts…' }),
      el('button', { type: 'button', class: 'secondary', 'data-hs-security': 'voice-on', text: 'Allow GPT-Live voice…', hidden: '' }),
      el('button', { type: 'button', class: 'secondary', 'data-hs-security': 'voice-off', text: 'Turn off GPT-Live voice', hidden: '' }),
    ]),
    el('p', { class: 'hint hs-security-risky-hint', text: 'Approvals: Hermes asks before it runs a command its checks flag as risky. Capiz offers only Approve once for such commands unless you turn this on: “This chat” and “Always” let later commands of the same kind run without asking, and Hermes may show a command differently from what runs (it removes secrets first).' }),
    el('div', { class: 'hs-gateway-actions' }, [
      el('button', { type: 'button', class: 'secondary', 'data-hs-security': 'risky-on', text: 'Offer “Always” for commands Hermes marks as risky…', hidden: '' }),
      el('button', { type: 'button', class: 'secondary', 'data-hs-security': 'risky-off', text: 'Stop offering “Always” for risky commands', hidden: '' }),
    ]),
    el('p', { class: 'hint hs-security-message', role: 'status', 'aria-live': 'polite' }),
  );
  card.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-hs-security]') : null;
    if (!button) return;
    if (button.dataset.hsSecurity === 'show-log') { void showBlockedAttempts(); return; }
    if (button.dataset.hsSecurity === 'risky-on' || button.dataset.hsSecurity === 'risky-off') {
      void setOfferAlwaysRisky(button.dataset.hsSecurity === 'risky-on');
      return;
    }
    void setVoiceWebRTC(button.dataset.hsSecurity === 'voice-on');
  });
  return card;
}

function ensureSecurityCard() {
  const main = document.getElementById(CARD_ID);
  if (!main || !main.parentElement) return null;
  let card = document.getElementById(SECURITY_CARD_ID);
  if (!card) {
    card = buildSecurityCard();
    main.after(card);
  }
  return card;
}

function renderSecurity(status = {}) {
  const card = ensureSecurityCard();
  if (!card) return;
  const facts = card.querySelector('.hs-security-facts');
  facts.replaceChildren();
  const voice = status.webRTC === 'voice' ? 'Allowed (local and network addresses stay blocked)'
    : (status.voiceWebRTCAllowed ? 'Allowed from the next launch' : 'Off (WebRTC is turned off)');
  const risky = status.offerAlwaysRisky === true;
  // sec-fix7: the approval card follows what native code says (false unless the person allowed it).
  setApprovalPolicy({ offerAlwaysRisky: risky });
  for (const node of [
    ...fact('GPT-Live voice', status.readOnly ? 'Off (read-only test)' : voice),
    ...fact('“Always” for risky commands', risky ? 'Offered (as Hermes offers it)' : 'Off (Approve once only)'),
  ]) facts.appendChild(node);
  const on = card.querySelector('[data-hs-security="voice-on"]');
  const off = card.querySelector('[data-hs-security="voice-off"]');
  on.hidden = Boolean(status.readOnly || status.voiceWebRTCAllowed);
  off.hidden = !status.voiceWebRTCAllowed;
  card.querySelector('[data-hs-security="risky-on"]').hidden = Boolean(status.readOnly || risky);
  card.querySelector('[data-hs-security="risky-off"]').hidden = !risky;
  card.querySelector('.hs-security-message').textContent = securityMessage;
}

async function refreshSecurity() {
  try { renderSecurity(await nativeCall('security.status') || {}); } catch { /* optional */ }
}

async function showBlockedAttempts() {
  const shown = await nativeCall('security.showLog').catch(() => false);
  securityMessage = shown ? '' : 'Click Show blocked attempts to see them.';
  const card = document.getElementById(SECURITY_CARD_ID);
  if (card) card.querySelector('.hs-security-message').textContent = securityMessage;
}

async function setVoiceWebRTC(enabled) {
  const result = await nativeCall('voice.webrtc.set', { enabled }).catch(() => null);
  if (enabled) {
    securityMessage = result?.allowed ? 'GPT-Live voice is allowed. Quit and reopen Capiz to use it.' : 'GPT-Live voice stays off.';
  } else {
    securityMessage = result?.relaunchRequired ? 'GPT-Live voice is off from the next launch. Quit and reopen Capiz to turn it off now.' : 'GPT-Live voice is off.';
  }
  await refreshSecurity();
}

// sec-fix7 (rck6-1): turning it on asks natively (Cancel is the default); turning it off doesn't ask.
async function setOfferAlwaysRisky(enabled) {
  const result = await nativeCall('approvals.policy.set', { offerAlwaysRisky: enabled }).catch(() => null);
  const now = result?.offerAlwaysRisky === true;
  setApprovalPolicy({ offerAlwaysRisky: now });
  if (enabled) {
    securityMessage = now ? 'Approval cards now offer “This chat” and “Always” for commands Hermes marks as risky, when the card shows no warning.' : '“Always” stays off for commands Hermes marks as risky.';
  } else {
    securityMessage = 'Approval cards offer only Approve once for commands Hermes marks as risky.';
  }
  await refreshSecurity();
}

function fact(label, value) {
  return [el('dt', { text: label }), el('dd', { text: value || '—' })];
}

function render(status = {}) {
  const card = ensureCard();
  if (!card) return;
  const state = String(status.state || 'unknown');
  const copy = stateCopy(state);
  card.dataset.state = copy.tone;
  card.querySelector('.hs-gateway-title').textContent = copy.label;
  const facts = card.querySelector('.hs-gateway-facts');
  facts.replaceChildren();
  const profiles = Array.isArray(status.profiles) ? status.profiles : [];
  for (const node of [
    ...fact('Address', status.apiOrigin || ''),
    ...fact('Version', status.codeVersion || status.version || ''),
    ...fact('Profiles', profiles.join(', ')),
  ]) facts.appendChild(node);
  const startButton = card.querySelector('[data-hs-action="start"]');
  startButton.hidden = state === 'ready' || state === 'draining';
  const systemButton = card.querySelector('[data-hs-action="system"]');
  if (systemButton) systemButton.hidden = !pagesAvailable();
  for (const button of card.querySelectorAll('[data-hs-action]')) button.disabled = busy;
  card.querySelector('.hs-gateway-message').textContent = lastMessage;
}

async function refresh() {
  try {
    const status = await nativeCall('gateway.status');
    render(status || {});
  } catch {
    render({ state: 'unknown' });
  }
  await refreshSecurity();
}

function clickTestConnection() {
  const test = document.getElementById('testConnectionButton');
  if (test && !test.disabled) test.click();
}

async function reconnect() {
  busy = true;
  lastMessage = 'Reconnecting…';
  await refresh();
  try {
    await nativeCall('gateway.identify', { refresh: true }).catch(() => null);
    clickTestConnection();
    lastMessage = '';
  } finally {
    busy = false;
    setTimeout(() => { void refresh(); }, 600);
  }
}

async function start() {
  busy = true;
  lastMessage = 'Starting Hermes… this can take up to a minute.';
  render({ state: 'starting' });
  try {
    const result = await nativeCall('gateway.start').catch((error) => ({ ok: false, message: String(error?.message || error) }));
    lastMessage = String(result?.message || '');
    if (result?.ok) clickTestConnection();
  } finally {
    busy = false;
    await refresh();
  }
}

function install() {
  if (!globalThis.HSNative) return;
  document.documentElement.classList.add('hs-native-local');
  ensureCard();
  applyPaneLabel();
  void refresh();
  if (typeof i18n.subscribeLocale === 'function') {
    try { i18n.subscribeLocale(() => applyPaneLabel()); } catch { /* optional */ }
  }
  window.addEventListener('hs:settings-open', (event) => {
    applyPaneLabel();
    const pane = event?.detail?.pane;
    if (!pane || pane === 'connections') void refresh();
  });
  window.addEventListener('hs:ready', () => { void refresh(); });
  window.addEventListener('hs:gateway-rediscovered', () => { void refresh(); });
  // Settings panes switch without an event; refresh when the Connections category is chosen.
  document.addEventListener('click', (event) => {
    const card = event.target instanceof Element ? event.target.closest('[data-settings-category="connections"]') : null;
    if (card) setTimeout(() => { void refresh(); }, 50);
  }, true);
}

try {
  install();
} catch (error) {
  console.warn('Capiz gateway panel unavailable', error);
}
