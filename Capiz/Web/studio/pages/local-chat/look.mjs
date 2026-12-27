// Capiz › Chat: tells the small windows how Capiz looks, at the start and whenever the theme or the letters change. It runs with the
// main page, not with the page of Chat: File > New Chat Window works without that page ever being opened.
import { lookBody } from './engine.mjs';

/** Set on the root by hand, but they belong to the main window. The zoom of the letters goes along: they are as large here as there. */
const NOT_LOOK = /^--hermes-(bottom-dock-height|.*-art)$/;
const WAIT_MS = 80;

/** What `chat.look` wants. null while the theme is not there yet. */
export function lookOf(root) {
  const { hermesTheme: theme = '', hermesMode, hermesEffectiveMode = hermesMode } = root.dataset;
  if (!/^[A-Za-z0-9:_-]{1,64}$/.test(theme) || !['light', 'dark'].includes(hermesMode)) return null;
  const names = Array.from(root.style).filter((name) => name.startsWith('--hermes-') && !NOT_LOOK.test(name));
  return lookBody({ theme, mode: hermesMode, effective: hermesEffectiveMode, vars: Object.fromEntries(names.map((name) => [name, root.style.getPropertyValue(name).trim()])) });
}

/** Returns a function that ends it. */
export function installChatLook({ call, root = document.documentElement, Observer = MutationObserver, later = setTimeout, never = clearTimeout }) {
  let told = '';
  let timer = 0;
  function tell() {
    timer = 0;
    const look = lookOf(root);
    const now = look && JSON.stringify(look);
    if (!now || now === told) return;
    told = now;
    // Not taken: said again with the next change.
    Promise.resolve(call('chat.look', look)).catch(() => { if (told === now) told = ''; });
  }
  const observer = new Observer(() => { timer ||= later(tell, WAIT_MS); });
  observer.observe(root, { attributes: true, attributeFilter: ['style', 'data-hermes-theme', 'data-hermes-mode', 'data-hermes-effective-mode'] });
  tell();
  return () => { observer.disconnect(); never(timer); };
}
