// Capiz: strings for the management pages (BUILD-PLAN §4.6, studio-architecture §5).
// t(key) from lib/i18n.mjs answers the active locale, then English, then the key itself. Page copy is not in
// lib/locales/en.mjs until the integrator merges it, so a lookup that comes back as its own key falls back to the
// English default the page ships in its strings.mjs. Plural objects ({one, other}) and {name} placeholders work in
// both paths (formatMessage).

import { t, getLocale, formatMessage, subscribeLocale } from '../lib/i18n.mjs';
import COMMON, { nav as NAV, shell as SHELL } from './strings.mjs';

function lookup(prefix, defaults) {
  const table = defaults && typeof defaults === 'object' ? defaults : {};
  return (name, params = {}) => {
    const key = `${prefix}.${name}`;
    let value = '';
    try { value = t(key, params); } catch { value = key; }
    if (value && value !== key) return value;
    const entry = Object.prototype.hasOwnProperty.call(table, name) ? table[name] : name;
    try {
      return formatMessage(entry, params, getLocale());
    } catch {
      return String(entry);
    }
  };
}

/** A translator for one page: name → 'studio.<pageId>.<name>', falling back to `defaults[name]`. */
export function pageStrings(pageId, defaults = {}) {
  return lookup(`studio.${String(pageId || 'page')}`, defaults);
}

/** Shared strings ('studio.common.<name>'), defaults in Web/studio/strings.mjs. */
export function commonStrings() {
  return lookup('studio.common', COMMON);
}

/** Sidebar/window titles ('studio.nav.<id>'). */
export function navStrings() {
  return lookup('studio.nav', NAV);
}

/** Shell copy ('studio.shell.<name>'). */
export function shellStrings() {
  return lookup('studio.shell', SHELL);
}

/** Re-render hook for locale changes; returns an unsubscribe function. */
export function onLocaleChange(fn) {
  try { return subscribeLocale(fn); } catch { return () => {}; }
}

export { getLocale };
