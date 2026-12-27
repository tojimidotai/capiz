// Capiz boot: prepare the local connection before the chat UI module evaluates.
//
// 1. Discover the local gateway through the native layer (control socket `identify`: listener
//    origin, served profiles, version, state). No secrets: no API key is read, stored or sent.
// 2. Seed the extension-UI settings for a local connection on first run, remove any API key an
//    earlier Capiz build copied in (tokenSource 'hermes-studio-local'), pin browser-only
//    options off, and point the "local dashboard" at the gateway listener so the UI uses the
//    session-authority socket (the native layer mints a ticket for every request).
// 3. Import the UI, then the desktop layout, then (Stage 2) the page shell studio/shell.mjs (sidebar nav, page host,
//    router). The shell is optional: when it is missing or fails, the chat works exactly as before and the sidebar
//    keeps its Agents button. <html data-hs-shell> records the outcome: loading | ready | failed | skipped.
// 4. (Stage 3) Once the shell is ready, the team surfaces load, each on its own: the direct chats shelf, the ⌘J
//    switcher and the rooms list (studio/team/shelf.mjs, switcher.mjs, rooms-list.mjs) and the agent card
//    (studio/team/agent-card.mjs). Settings › Desktop (native/extras-panel.mjs) loads beside the gateway panel.
//    A module that is missing or fails leaves today's surface; <html data-hs-team> records ready | partial | skipped.
//    (Stage 3, K1) Before them, the composer's view layer (native/composer.mjs; DESIGN-3 §7): it re-parents chat-core's
//    composer nodes by id behind hs.studio.flags.composerV2; <html data-hs-composer> records ready | failed. The room
//    surfaces (studio/team/room-bar.mjs, room-details.mjs, room-sheets.mjs; DESIGN-3 §5.6, §5.9) load with the team.
//
// Everything here is wrapped so a failure can never stop the UI from loading.

const STUDIO_LOCAL_TOKEN_SOURCE = 'hermes-studio-local';
const SAVED_SECRETS_KEY = 'hermesBrowserSavedConnectionSecrets';
// What the first Capiz builds seeded, so an untouched seed can move to the Capiz look.
const LEGACY_APPEARANCE_SEED = Object.freeze({ appearanceTheme: 'midnight', fontProfile: 'space-grotesk' });

// Stage 3 (DESIGN-3 §5, §6): the team surfaces (loadTeamSurfaces). Declared before the first top-level await, so the
// list is ready whenever the loader runs.
const TEAM_MODULES = Object.freeze([
  '../studio/team/shelf.mjs',
  '../studio/team/switcher.mjs',
  '../studio/team/rooms-list.mjs',
  '../studio/team/agent-card.mjs',
  '../studio/team/room-bar.mjs',
  '../studio/team/room-details.mjs',
  '../studio/team/room-sheets.mjs',
]);

const STUDIO_SETTINGS_PATCH = Object.freeze({
  // Browser-only features stay off in the desktop app.
  includeTabs: false,
  includePageText: false,
  includeSelectedText: false,
  gmailCaptureEnabled: false,
  browserControlEnabled: false,
  browserControlPaused: false,
  inlineAssistEnabled: false,
  wakeWordBrowserFallback: false,
  transcriptProvider: 'default',
  panelResidencyMode: 'global',
});

/** 'studio' theme/font when the identity layer ships them (checked at boot), else the legacy pair. */
async function studioAppearanceDefaults() {
  const defaults = { ...LEGACY_APPEARANCE_SEED };
  const hasId = (entry, id) => entry === id || (entry && typeof entry === 'object' && (entry.value === id || entry.id === id));
  try {
    const themes = await import('../lib/appearance-themes.mjs');
    if (Array.isArray(themes.APPEARANCE_THEMES) && themes.APPEARANCE_THEMES.some((t) => hasId(t, 'studio'))) {
      defaults.appearanceTheme = 'studio';
    }
  } catch (error) {
    console.warn('Capiz boot: theme list unavailable', error);
  }
  try {
    const prefs = await import('../lib/appearance-preferences.mjs');
    if (Array.isArray(prefs.FONT_PROFILES) && prefs.FONT_PROFILES.some((f) => hasId(f, 'studio'))) {
      defaults.fontProfile = 'studio';
    }
  } catch (error) {
    console.warn('Capiz boot: font profiles unavailable', error);
  }
  return defaults;
}

function stripStudioLocalKey(connection) {
  if (!connection || typeof connection !== 'object' || connection.tokenSource !== STUDIO_LOCAL_TOKEN_SOURCE) return false;
  connection.apiKey = '';
  connection.tokenSource = '';
  return true;
}

/** Saved-connection secret records holding a key an earlier build copied from ~/.hermes/.env. */
async function withoutStudioLocalSecrets(secrets) {
  if (!secrets || typeof secrets !== 'object') return null;
  const next = { ...secrets };
  let crypto = null;
  let changed = false;
  for (const [id, record] of Object.entries(secrets)) {
    let tokenSource = '';
    if (record && typeof record === 'object' && record.v === 1 && record.iv && record.ct) {
      try {
        crypto = crypto || await import('../lib/saved-connection-secrets-crypto.mjs');
        tokenSource = (await crypto.decryptSavedConnectionSecretBag(record))?.tokenSource || '';
      } catch {
        tokenSource = '';
      }
    } else if (record && typeof record === 'object') {
      tokenSource = String(record.tokenSource || '');
    }
    if (tokenSource === STUDIO_LOCAL_TOKEN_SOURCE) {
      delete next[id];
      changed = true;
    }
  }
  return changed ? next : null;
}

async function seedConnection() {
  const native = window.HSNative;
  if (!native || !window.chrome || !window.chrome.storage) return;
  const discovery = await native.call('gateway.discover').catch(() => ({ ok: false }));
  const listener = String(discovery.listener || discovery.apiOrigin || '').replace(/\/+$/, '');
  window.Capiz.gateway = {
    listener,
    profiles: Array.isArray(discovery.profiles) ? discovery.profiles : [],
    version: discovery.version || discovery.codeVersion || '',
    activeProfile: discovery.activeProfile || '',
    state: discovery.state || (listener ? 'ready' : 'stopped'),
    // For the first screen and Agents without Hermes (lib/first-start.mjs): Hermes' own app is on this Mac; Capiz was connected here before.
    bundledEngineAvailable: discovery.bundledEngineAvailable === true,
    seen: false,
  };

  const storage = window.chrome.storage.local;
  const stored = await storage.get(['hermesBrowserSettings', 'hs.seededAt', 'hs.appearanceSeed', 'hermesDesktopRosterUrl', SAVED_SECRETS_KEY]);
  window.Capiz.gateway.seen = Boolean(stored.hermesDesktopRosterUrl);
  let settings = stored.hermesBrowserSettings && typeof stored.hermesBrowserSettings === 'object'
    ? { ...stored.hermesBrowserSettings } : null;
  const updates = {};
  const appearance = await studioAppearanceDefaults();

  if (!settings) {
    settings = {
      connectionMode: 'local',
      connectionTransport: 'local-api',
      gatewayMode: 'local-api',
      // Never contacted in native mode: the proxy answers the P2 ticket route natively and refuses
      // everything else on :8642. The UI talks to the gateway listener (hermesDesktopRosterUrl).
      gatewayUrl: 'http://127.0.0.1:8642',
      apiKey: '',
      tokenSource: '',
      sessionId: '',
      // Capiz: new chats start untitled so the gateway auto-titles them.
      sessionTitle: 'New chat',
      sessionStartupMode: 'new-session',
      textZoomPercent: 110,
      fontProfile: appearance.fontProfile,
      appearanceTheme: appearance.appearanceTheme,
      colorMode: 'system', // light or dark, as this Mac is
      maxLocalMessages: 80,
    };
    updates['hs.seededAt'] = Date.now();
    updates['hs.appearanceSeed'] = appearance;
  } else {
    // Capiz holds no secret for the local gateway: drop a key an earlier build copied in.
    stripStudioLocalKey(settings);
    if (Array.isArray(settings.savedConnections)) {
      settings.savedConnections = settings.savedConnections.map((entry) => {
        if (!entry || typeof entry !== 'object' || !entry.connection || typeof entry.connection !== 'object') return entry;
        const connection = { ...entry.connection };
        return stripStudioLocalKey(connection) ? { ...entry, connection } : entry;
      });
    }
    // An appearance the user never changed follows the current Capiz default.
    const seed = stored['hs.appearanceSeed'] && typeof stored['hs.appearanceSeed'] === 'object'
      ? stored['hs.appearanceSeed'] : (stored['hs.seededAt'] ? LEGACY_APPEARANCE_SEED : null);
    if (seed && settings.appearanceTheme === seed.appearanceTheme && settings.fontProfile === seed.fontProfile
      && (seed.appearanceTheme !== appearance.appearanceTheme || seed.fontProfile !== appearance.fontProfile)) {
      settings.appearanceTheme = appearance.appearanceTheme;
      settings.fontProfile = appearance.fontProfile;
      updates['hs.appearanceSeed'] = appearance;
    }
  }
  Object.assign(settings, STUDIO_SETTINGS_PATCH);
  updates.hermesBrowserSettings = settings;

  const secrets = await withoutStudioLocalSecrets(stored[SAVED_SECRETS_KEY]);
  if (secrets) updates[SAVED_SECRETS_KEY] = secrets;

  // The gateway listener plays the part of the "local dashboard" (REST + /api/ws, ticket-authenticated).
  if (listener && (settings.connectionMode || 'local') === 'local') {
    updates.hermesDesktopRosterUrl = { url: listener, cachedAt: Date.now() };
  }
  await storage.set(updates);
}

try {
  await seedConnection();
} catch (error) {
  console.error('Capiz boot: connection seeding failed', error);
}
// Security round 7 (sec-fix7, rck6-1): whether approval cards may offer "This chat" / "Always" for requests Hermes marks
// as risky is a native setting (Settings › Hermes on this Mac › Network protection). The card treats it as off until
// native code says otherwise. Not awaited: nothing waits for it.
void import('../lib/approval-policy.mjs').then(async ({ setApprovalPolicy }) => {
  const status = await window.HSNative?.call?.('security.status');
  setApprovalPolicy({ offerAlwaysRisky: status?.offerAlwaysRisky === true });
}).catch(() => undefined);
// Capiz: start the desktop layout alongside the UI module (not after it), so the window
// shell is in place before the startup screen fades. layout.mjs only needs the parsed DOM and
// fills the chats list on the first hs:ready if chat-core's hooks are not installed yet.
const studioUi = import('../sidepanel.js');
// Desktop window layout (sidebar, centred column, titlebar band). Owned by native/layout.mjs.
const studioLayout = import('./layout.mjs').then(() => true, (error) => {
  console.error('Capiz layout failed to load', error);
  return false;
});
// Capiz (Stage 2): the page shell, after the layout it mounts its nav into (window.__hsLayout). Not awaited:
// nothing in the chat waits for it.
void studioLayout.then(loadStudioShell).catch((error) => {
  console.warn('Capiz: page shell setup failed', error);
});
// Capiz: Settings > Hermes on this Mac status card (replaces the extension's connection form).
import('./gateway-panel.mjs').catch((error) => {
  console.error('Capiz gateway panel failed to load', error);
});
// Capiz (Stage 3, N2): Settings › Desktop (notifications, close modes, menu bar icon, quick ask). Optional;
// imported once the chat module has settled (see loadTeamSurfaces for why).
const loadExtrasPanel = () => import('./extras-panel.mjs').catch((error) => {
  console.warn('Capiz: Settings › Desktop is unavailable (native/extras-panel.mjs did not load)', error?.message);
});
studioUi.then(loadExtrasPanel, loadExtrasPanel);
await studioUi;

/** Footer Agents button back when no page nav exists (native/layout.mjs navUnavailable; a nav mounted later removes it). */
function keepAgentsReachable(reason) {
  if (document.getElementById('hsNav')) return;
  try { globalThis.__hsLayout?.navUnavailable?.(reason); } catch { /* layout hooks absent */ }
}

async function loadStudioShell(layoutLoaded) {
  const root = document.documentElement;
  // Without the desktop sidebar there is nowhere to put the nav: keep the stock chat layout as it is.
  if (!layoutLoaded || !globalThis.__hsLayout) {
    root.dataset.hsShell = 'skipped';
    return;
  }
  root.dataset.hsShell = 'loading';
  try {
    await import('../studio/shell.mjs');
  } catch (error) {
    root.dataset.hsShell = 'failed';
    console.warn('Capiz: pages are unavailable (studio/shell.mjs did not load); the chat is unaffected', error);
    keepAgentsReachable('shell-failed');
    return;
  }
  root.dataset.hsShell = 'ready';
  // A shell that loads but never mounts its nav must not take Agents away: look once the chat is up (and again
  // later, in case the chat takes long to connect). mountNav removes the fallback whenever the nav does arrive.
  globalThis.addEventListener('hs:ready', () => setTimeout(() => keepAgentsReachable('no-nav'), 3000), { once: true });
  setTimeout(() => keepAgentsReachable('no-nav'), 15000);
  // After the chat module has finished evaluating: a dynamic import issued while sidepanel.js is still in its top-level
  // awaits (startup readiness) and that shares modules with it never settles in WebKit (seen in Stage 3 W2).
  const afterUi = () => { void loadComposer().then(loadTeamSurfaces); };
  studioUi.then(afterUi, afterUi);
}

// Stage 3 (K1): the composer's view layer, first and on its own (same WebKit rule: only after the chat module settled).
// When it is missing or fails, today's composer stays exactly as it is.
async function loadComposer() {
  const root = document.documentElement;
  try {
    await import('./composer.mjs');
    root.dataset.hsComposer = 'ready';
  } catch (error) {
    root.dataset.hsComposer = 'failed';
    console.warn('Capiz: native/composer.mjs did not load; the composer stays as before', error?.message);
  }
}

// Each import is guarded on its own, so one missing or failing module never takes another (or the chat) down. They need
// the kit the shell loaded and the slots native/layout.mjs made; the modules register their own window.__hsTeam entries
// and command handlers.
async function loadTeamSurfaces() {
  const root = document.documentElement;
  if (!globalThis.__hsLayout) {
    root.dataset.hsTeam = 'skipped';
    return;
  }
  root.dataset.hsTeam = 'loading';
  let loaded = 0;
  for (const spec of TEAM_MODULES) {
    try {
      await import(spec);
      loaded += 1;
    } catch (error) {
      console.warn(`Capiz: ${spec} did not load; that surface stays as before`, error?.message);
    }
  }
  root.dataset.hsTeam = loaded === TEAM_MODULES.length ? 'ready' : 'partial';
}
