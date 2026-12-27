// Capiz › Hermes Market: small view helpers shared by Discover, the detail panel, Installed and the flows
// (category glyphs, tier badges, plugin tiles). Remote catalog images load through kit.imageTile (the native proxy,
// image hosts only, product decision); the monogram stays while loading, on error, offline and in the read-only test.

import { registerIcons } from '../../kit.mjs';

// Page-local glyphs (own artwork, 16×16, 1.5 stroke, DESIGN §5.7).
registerIcons({
  'market:wave': '<path d="M2.25 8h1M4.75 5.75v4.5M7.25 3.5v9M9.75 5.25v5.5M12.25 6.75v2.5M13.75 8h.01"/>',
  'market:window': '<rect x="2.25" y="3" width="11.5" height="10" rx="1.75"/><path d="M2.25 5.75h11.5"/><path d="M4.4 4.4h.01M5.9 4.4h.01"/>',
});

const CATEGORY_GLYPHS = Object.freeze({
  tools: 'tools', automation: 'routines', memory: 'memory', models: 'cpu', voice: 'market:wave', web: 'globe',
  platform: 'message', general: 'spark', desktop: 'market:window', uncategorized: 'puzzle',
});

export function categoryGlyph(category) {
  return CATEGORY_GLYPHS[category] || 'puzzle';
}

/** The tier badge: Official (accent, seal), Verified (ok outline, check), Community (neutral). */
export function tierBadge(kit, t, tier) {
  const key = tier === 'official' || tier === 'verified' ? tier : 'community';
  const node = kit.badge({ text: t(`tier_${key}`), tone: key === 'official' ? 'accent' : key === 'verified' ? 'outline-ok' : 'neutral', title: t(`tierHelp_${key}`) });
  if (key !== 'community') {
    node.classList.add('hs-market-tier');
    node.prepend(kit.icon(key === 'official' ? 'seal' : 'check', { size: 10 }));
  }
  return node;
}

/** A plugin tile: the catalog image when allowed (never in the read-only test), else the monogram. */
export function pluginTile(ctx, { name, title, image = '', category = '', size = 36, removed = false } = {}) {
  const { kit } = ctx;
  // The corner glyph only where it can be read (36 px and up); small row tiles keep the initials alone.
  const glyph = size < 34 ? undefined : (removed ? 'slash-circle' : (category ? categoryGlyph(category) : undefined));
  if (image && !ctx.api.readOnly) {
    return kit.imageTile({ src: image, name: title || name, id: name, size, glyph, alt: title || name });
  }
  return kit.monogram(title || name, { id: name, size, glyph });
}

/** "a, b and 2 more" (at most `max` names). */
export function shortList(items, max = 4) {
  const list = (Array.isArray(items) ? items : []).filter(Boolean);
  if (list.length <= max) return list.join(', ');
  return `${list.slice(0, max).join(', ')} +${list.length - max}`;
}

/** Open an https link in the default browser (never inside Capiz). */
export function openExternal(url) {
  try { globalThis.HSNative?.call?.('shell.openExternal', { url: String(url) })?.catch?.(() => {}); } catch { /* ignore */ }
}

/** A short date ("2 Oct 2026") for catalog dates given as YYYY-MM-DD. */
export function shortDate(fmt, value) {
  const text = String(value || '');
  if (!text) return '';
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T12:00:00Z` : text);
  if (!Number.isFinite(ms)) return text;
  try { return fmt.dateTime(ms, { style: 'date' }); } catch { return text; }
}

/** A readable name for a plugin without a catalog title ("tidy-files" → "Tidy files"); ids stay visible elsewhere. */
export function prettyName(name) {
  const text = String(name || '').split('/').pop().replace(/[-_]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : String(name || '');
}
