// Capiz, Stage 3 (F2 s3-model): agent identity (DESIGN-3 §3.2, §3.4, §6.3, §6.5, §14). Pure: no DOM access at
// import time or in any function here; the asset cache takes its reader from the caller.
//
// - `resolvePicture(row, assetCache)` → the record `kit.agentAvatar` draws: `{ kind: 'image'|'monogram'|'face'|
//   'legacy-shape'|'fallback', src?, hue?, mark?, initials?, faceSeed?, shape?, color?, tint?, pendingAsset? }`, with
//   the precedence of §3.2: Hermes asset → a legacy shape set by another Hermes app → the Hermes face (vendored
//   generator, shown as an <img> data URL, never innerHTML) → initials on the hash hue.
// - `ui_meta` is untrusted (any Hermes client writes it): `__proto__` / `constructor` / `prototype` keys are dropped,
//   hues and marks come from allowlists, initials are at most 2 graphemes with invisible and bidi characters removed
//   (`stripInvisibles`, classification by Unicode property; THREAT-MODEL §7 rule 10), `bytes` must be an integer, and
//   unknown fields are ignored.
// - The 12 hues and 16 marks (ids, names, colours) of §3.4; the monogram as an SVG image (initials or a `mark:` glyph
//   from studio/icons.mjs, registered by F1; until a mark is registered the initials are drawn instead).
// - Images are only `data:` (PNG/JPEG/WebP/GIF base64 whose bytes match, or our own SVG) or `blob:` URLs, so the header
//   CSP (`img-src hermes-studio://app/assets/ data: blob:`) never blocks an avatar. Should `data:` ever be dropped,
//   `pictureSrc` is the one place to convert to `blob:` URLs (DESIGN-3 §14).

import { stripInvisibles } from '../../lib/text-safety.mjs';
import {
  botsMetaOf, cleanDisplayName, graphemes, HUE_IDS as HUE_ID_LIST, MARK_IDS as MARK_ID_LIST, profileIdOf, safeObject, shownNameOf,
} from '../../lib/team-model.mjs';
import { AVATAR_CACHE_TTL_MS } from '../../lib/room-avatar.mjs';
import { blobatar } from '../../lib/vendor/blobatar-2.0.0.js';
import { hasIcon, iconInner } from '../icons.mjs';

// ---------------------------------------------------------------------------------------------------------------
// Hues and marks (DESIGN-3 §3.4). Fixed colours: they are baked into PNGs other apps show, so they never follow the theme.

const WHITE = '#FFFFFF';
const INK = '#1C1830';

export const HUES = Object.freeze([
  { id: 'violet', name: 'Violet', top: '#876AF3', bottom: '#5A3DD6', mark: WHITE, rim: '#B29BFF' },
  { id: 'iris', name: 'Iris', top: '#6474EC', bottom: '#3F4FD0', mark: WHITE, rim: '#9EAAFF' },
  { id: 'azure', name: 'Azure', top: '#2C7CD8', bottom: '#1C63C6', mark: WHITE, rim: '#6CC2FF' },
  { id: 'teal', name: 'Teal', top: '#14897B', bottom: '#0A7367', mark: WHITE, rim: '#4FE6D0' },
  { id: 'jade', name: 'Jade', top: '#208B5A', bottom: '#127448', mark: WHITE, rim: '#62E0A4' },
  { id: 'lime', name: 'Lime', top: '#CDEA6A', bottom: '#86B02A', mark: INK, rim: '#E6F7A6' },
  { id: 'amber', name: 'Amber', top: '#FFD36B', bottom: '#E09A12', mark: INK, rim: '#FFE7A8' },
  { id: 'tangerine', name: 'Tangerine', top: '#C55F20', bottom: '#AD450B', mark: WHITE, rim: '#FFAC6B' },
  { id: 'coral', name: 'Coral', top: '#D44D54', bottom: '#BC323D', mark: WHITE, rim: '#FF9696' },
  { id: 'rose', name: 'Rose', top: '#CC4C86', bottom: '#B2326C', mark: WHITE, rim: '#FF99C8' },
  { id: 'orchid', name: 'Orchid', top: '#A558DD', bottom: '#8A3DCC', mark: WHITE, rim: '#E2A6FF' },
  { id: 'graphite', name: 'Graphite', top: '#80869A', bottom: '#454A5C', mark: WHITE, rim: '#B9BFD0' },
].map((hue) => Object.freeze(hue)));

export const HUE_IDS = HUE_ID_LIST; // the same frozen list as lib/team-model.mjs (a test checks HUES follows it)

export const MARKS = Object.freeze([
  'Spark', 'Leaf', 'Compass', 'Book', 'Wrench', 'Bell', 'House', 'Chart',
  'Pen', 'Note', 'Globe', 'Shield', 'Flask', 'Camera', 'Cup', 'Moon',
].map((name) => Object.freeze({ id: name.toLowerCase(), name, icon: `mark:${name.toLowerCase()}` })));

export const MARK_IDS = MARK_ID_LIST;

/** The same 32-bit FNV-1a hash `kit.monogram` uses (studio/kit.mjs `hashString`), so hues agree across the kit. */
export function stableHash(value) {
  let hash = 2166136261;
  const text = String(value || '');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** The hue record for an id, or null. */
export function hueById(id) {
  return HUES.find((hue) => hue.id === id) || null;
}

/** The automatic hue for an agent: HUES[stableHash(agentId) mod 12]. */
export function autoHue(agentId) {
  return HUES[stableHash(agentId) % HUES.length];
}

/** The mark record for an id, or null. */
export function markById(id) {
  return MARKS.find((mark) => mark.id === id) || null;
}

// ---------------------------------------------------------------------------------------------------------------
// Initials

/** Initials from untrusted input: invisible, control and bidi characters removed, no spaces, at most 2 graphemes. */
export function cleanInitials(value) {
  if (typeof value !== 'string' || !value) return '';
  let text = value.length > 256 ? value.slice(0, 256) : value;
  try { text = text.normalize('NFC'); } catch { /* keep */ }
  text = stripInvisibles(text).replace(/\s+/g, '');
  return graphemes(text).slice(0, 2).join('');
}

/** Initials for a shown name ("Weather brief" → "WB", "csv-tools" → "CT", "bumble" → "Bu"); '?' when empty. */
export function initialsFor(name) {
  const text = cleanDisplayName(typeof name === 'string' ? name : shownNameOf(name), { max: 256 });
  const words = text.replace(/[_./:-]+/g, ' ').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) {
    const letters = graphemes(words[0]);
    return `${letters[0].toLocaleUpperCase()}${(letters[1] || '').toLocaleLowerCase()}`;
  }
  return `${graphemes(words[0])[0]}${graphemes(words[1])[0]}`.toLocaleUpperCase();
}

// ---------------------------------------------------------------------------------------------------------------
// ui_meta (untrusted)

const BYTES_MAX = 2_000_000; // Hermes refuses assets over 2 MB (methods_profiles.py set_asset, 4069)

/**
 * Capiz's own picture recipe (`ui_meta['hermes-studio'] = { v: 1, picture: { kind, hue?, mark?, initials?, bytes? } }`,
 * DESIGN-3 §6.5) → `{ kind: 'monogram'|'picture', hue?, mark?, initials?, bytes? }` or null. Anything off the
 * allowlists is dropped; a recipe with an unknown kind or version is ignored.
 */
export function parseStudioRecipe(uiMeta) {
  const meta = safeObject(uiMeta);
  const studio = meta ? safeObject(meta['hermes-studio']) : null;
  if (!studio || studio.v !== 1) return null;
  const picture = safeObject(studio.picture);
  if (!picture || (picture.kind !== 'monogram' && picture.kind !== 'picture')) return null;
  const out = { kind: picture.kind };
  if (typeof picture.bytes === 'number' && Number.isSafeInteger(picture.bytes) && picture.bytes > 0 && picture.bytes <= BYTES_MAX) out.bytes = picture.bytes;
  if (picture.kind === 'monogram') {
    if (typeof picture.hue === 'string' && HUE_IDS.includes(picture.hue)) out.hue = picture.hue;
    if (typeof picture.mark === 'string' && MARK_IDS.includes(picture.mark)) out.mark = picture.mark;
    const initials = cleanInitials(picture.initials);
    if (initials) out.initials = initials;
  }
  return out;
}

/** The shapes other Hermes apps draw (`hermes-bots.shape` when `imageKind === 'shape'`). */
export const LEGACY_SHAPES = Object.freeze(['circle', 'blob', 'squircle', 'pill', 'triangle', 'hexagon', 'cloud', 'drop']);
const COLOR_RE = /^(?:#[0-9a-f]{3}|#[0-9a-f]{6}|#[0-9a-f]{8}|hsla?\(\s*\d{1,3}(?:\.\d+)?(?:deg)?\s*(?:,\s*|\s+)\d{1,3}(?:\.\d+)?%\s*(?:,\s*|\s+)\d{1,3}(?:\.\d+)?%\s*(?:(?:,|\/)\s*(?:0|1|0?\.\d+|\d{1,3}%))?\s*\)|rgba?\(\s*\d{1,3}\s*(?:,\s*|\s+)\d{1,3}\s*(?:,\s*|\s+)\d{1,3}\s*(?:(?:,|\/)\s*(?:0|1|0?\.\d+|\d{1,3}%))?\s*\))$/i;

/** A legacy shape set by another Hermes app → `{ shape, color }` (valid shape and plain colour only) or null. */
export function parseLegacyShape(botsMeta) {
  const bots = safeObject(botsMeta);
  if (!bots || bots.imageKind !== 'shape') return null;
  const shape = typeof bots.shape === 'string' ? bots.shape.trim() : '';
  const color = typeof bots.color === 'string' ? bots.color.trim() : '';
  if (!LEGACY_SHAPES.includes(shape) || color.length > 64 || !COLOR_RE.test(color)) return null;
  return { shape, color };
}

/** True when another app gave the agent a pet look (Capiz shows the Hermes face instead; nothing is fetched). */
export function hasPet(botsMeta) {
  const bots = safeObject(botsMeta);
  return Boolean(bots && typeof bots.pet === 'string' && bots.pet.trim());
}

function revisionOf(revisions, key) {
  const value = safeObject(revisions)?.[key];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/**
 * Everything the card and the write path read from a fresh `profiles.list` row, validated:
 * `{ id, shownName, title, description, hasAvatar, recipe, legacyShape, pet, revisions: {'hermes-bots', 'hermes-studio'} }`.
 * `title` is the cleaned hermes-bots title ('' when unset), `shownName` the resolved name.
 */
export function readIdentity(row) {
  const bots = botsMetaOf(row);
  return {
    id: profileIdOf(row),
    shownName: shownNameOf(row),
    title: cleanDisplayName(bots?.title),
    description: typeof row?.description === 'string' ? row.description.slice(0, 2000) : '',
    hasAvatar: row?.has_avatar === true,
    recipe: parseStudioRecipe(row?.ui_meta),
    legacyShape: parseLegacyShape(bots),
    pet: hasPet(bots),
    revisions: {
      'hermes-bots': revisionOf(row?.ui_meta_revisions, 'hermes-bots'),
      'hermes-studio': revisionOf(row?.ui_meta_revisions, 'hermes-studio'),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Image sources

const RASTER_DATA_RE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;
const RASTER_MAX_CHARS = 2_800_000; // 2 MB of bytes in base64 plus the prefix
const MAGIC = {
  png: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47,
  jpeg: (b) => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF,
  gif: (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38,
  webp: (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
};

function base64Head(text, count = 16) {
  try {
    const raw = atob(text.slice(0, count));
    return Array.from(raw, (char) => char.charCodeAt(0));
  } catch { return []; }
}

/** A raster data URL whose declared type matches its bytes → `{ mime, type, bytes }` (decoded size), else null. */
export function parseRasterDataUrl(src) {
  if (typeof src !== 'string' || src.length > RASTER_MAX_CHARS) return null;
  const match = RASTER_DATA_RE.exec(src);
  if (!match) return null;
  const type = match[1];
  if (!MAGIC[type](base64Head(match[2]))) return null;
  const body = match[2];
  const pad = body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0;
  return { mime: `image/${type}`, type, bytes: Math.floor(body.length * 3 / 4) - pad };
}

/** True for image sources Capiz may set on an <img>: our SVG data URLs, checked raster data URLs, or blob: URLs. */
export function isSafeImageSrc(src) {
  if (typeof src !== 'string' || !src) return false;
  if (src.startsWith('blob:')) return /^blob:hermes-studio:\/\/app\/[0-9a-f-]{36}$/i.test(src) || /^blob:null\/[0-9a-f-]{36}$/i.test(src);
  if (src.startsWith('data:image/svg+xml;charset=utf-8,')) return src.length <= 200_000;
  return Boolean(parseRasterDataUrl(src));
}

function svgDataUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

const FONT_STACK = "ui-rounded, 'SF Pro Rounded', -apple-system, BlinkMacSystemFont, system-ui, sans-serif";

/** The mark's inner SVG markup (16 px grid, stroke drawing) from studio/icons.mjs, or '' when not registered yet. */
export function markInner(markId) {
  const mark = markById(markId);
  if (!mark || !hasIcon(mark.icon)) return '';
  const inner = String(iconInner(mark.icon) || '');
  return /<script|on[a-z]+\s*=|javascript:|href|<foreignObject|<image/i.test(inner) ? '' : inner;
}

/**
 * The monogram as SVG markup (DESIGN-3 §3.4): a 135° gradient disc between the hue's body stops, a rim-light arc
 * across the upper third in the rim colour at 60 %, a white inner rim at 14 %, and the mark (a `mark:` glyph) or the
 * initials (bold rounded system font at 42 % of the diameter; under 32 px only the first) in the hue's mark colour.
 * `size` is the display size in px (stroke widths are kept at about 1 px there).
 */
export function monogramSvg({ hue, mark, initials = '', size = 96 } = {}) {
  const h = hueById(hue) || HUES[0];
  const px = Math.max(8, Math.min(1024, Math.round(Number(size) || 96)));
  const unit = 100 / px; // one display pixel in viewBox units
  const inner = mark ? markInner(mark) : '';
  let glyph = '';
  if (inner) {
    const scale = 50 / 16; // the glyph spans half the diameter
    const stroke = Math.max(1.4 * unit, 4.5) / scale;
    glyph = `<g transform="translate(25 25) scale(${scale.toFixed(4)})" fill="none" stroke="${h.mark}" stroke-width="${stroke.toFixed(3)}" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`;
  } else {
    const letters = graphemes(cleanInitials(initials) || '?');
    const text = px < 32 ? letters.slice(0, 1).join('') : letters.join('');
    glyph = `<text x="50" y="50" dy="0.04em" text-anchor="middle" dominant-baseline="central" font-family="${FONT_STACK}" font-weight="700" font-size="42" fill="${h.mark}">${escapeXml(text)}</text>`;
  }
  const rim = (49.5 - unit / 2).toFixed(3);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${px}" height="${px}">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${h.top}"/><stop offset="1" stop-color="${h.bottom}"/></linearGradient></defs>`
    + '<circle cx="50" cy="50" r="50" fill="url(#g)"/>'
    + `<path d="M 9.3 33.3 A ${rim} ${rim} 0 0 1 90.7 33.3" fill="none" stroke="${h.rim}" stroke-opacity="0.6" stroke-width="${unit.toFixed(3)}" stroke-linecap="round"/>`
    + `<circle cx="50" cy="50" r="${rim}" fill="none" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="${unit.toFixed(3)}"/>`
    + glyph
    + '</svg>';
}

/** The monogram as an <img> source. */
export function monogramDataUrl(options = {}) {
  return svgDataUrl(monogramSvg(options));
}

const FACE_CACHE = new Map();
const FACE_CACHE_MAX = 256;

/**
 * The Hermes face for a seed (the vendored blobatar generator, the same face every Hermes app draws for that name) →
 * `{ src, tint }` (`src` an SVG data URL for an <img>; `tint` the face's own colour for the disc behind it) or null when
 * the generator throws or returns anything but a plain SVG.
 */
export function faceImage(seed, { generator = blobatar } = {}) {
  const key = String(seed ?? '').slice(0, 256);
  if (!key) return null;
  if (generator === blobatar && FACE_CACHE.has(key)) return FACE_CACHE.get(key);
  let result = null;
  try {
    const svg = String(generator(key, { size: 64 }) || '').trim();
    const plain = svg.startsWith('<svg') && svg.endsWith('</svg>') && svg.length <= 100_000
      && !/<script|<foreignObject|<image|<use|href\s*=|\son[a-z]+\s*=|javascript:|url\(\s*['"]?(?!#)/i.test(svg);
    if (plain) {
      const tint = /fill="(#[0-9a-fA-F]{6})"/.exec(svg)?.[1] || '';
      result = Object.freeze({ src: svgDataUrl(svg), tint });
    }
  } catch { result = null; }
  if (generator === blobatar) {
    if (FACE_CACHE.size >= FACE_CACHE_MAX) FACE_CACHE.delete(FACE_CACHE.keys().next().value);
    FACE_CACHE.set(key, result);
  }
  return result;
}

// Capiz's own simple drawings of the legacy shape names (read-only display of a choice made in another app).
const SHAPE_PATHS = Object.freeze({
  circle: '<circle cx="50" cy="50" r="30"/>',
  blob: '<path d="M50 20c17 0 31 11 30 29-1 17-13 31-31 31-17 0-30-14-30-31 0-17 14-29 31-29z"/>',
  squircle: '<rect x="20" y="20" width="60" height="60" rx="20"/>',
  pill: '<rect x="16" y="30" width="68" height="40" rx="20"/>',
  triangle: '<path d="M50 20 82 76H18z" stroke-linejoin="round" stroke-width="8"/>',
  hexagon: '<path d="M50 18 78 34v32L50 82 22 66V34z" stroke-linejoin="round" stroke-width="6"/>',
  cloud: '<path d="M32 72a14 14 0 0 1-2-28 20 20 0 0 1 38-6 16 16 0 0 1 2 34z"/>',
  drop: '<path d="M50 16c0 0-26 28-26 44a26 26 0 0 0 52 0c0-16-26-44-26-44z"/>',
});

/** A legacy shape on a neutral disc as an <img> source, or '' for an unknown shape or colour. */
export function legacyShapeDataUrl(shape, color) {
  const parsed = parseLegacyShape({ imageKind: 'shape', shape, color });
  if (!parsed) return '';
  const fill = escapeXml(parsed.color);
  const body = SHAPE_PATHS[parsed.shape].replace(/^<(\w+)/, `<$1 fill="${fill}" stroke="${fill}"`);
  return svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="96" height="96"><circle cx="50" cy="50" r="50" fill="#E9E7F0"/>${body}</svg>`);
}

// ---------------------------------------------------------------------------------------------------------------
// Asset cache (one shared cache, today's freshness window, at most 4 parallel reads)

/**
 * `fetchAsset(id)` → `profiles.get_asset {name, asset:'avatar'}`'s answer (`{found, data, size, mime}`). Returns
 * `{ peek(id), isFresh(id), load(id, {force}), set(id, entry), invalidate(id), clear(), stats() }`. Entries are
 * `{ found, src?, size, fetchedAt }`; `src` is set only for a raster data URL whose bytes match its type.
 */
export function createAssetCache({ fetchAsset, ttlMs = AVATAR_CACHE_TTL_MS, maxParallel = 4, maxEntries = 256, now = () => Date.now() } = {}) {
  const entries = new Map();
  const inflight = new Map();
  const queue = [];
  let active = 0;
  let reads = 0;
  let refused = 0;

  const pump = () => {
    while (active < Math.max(1, maxParallel) && queue.length) {
      const job = queue.shift();
      active += 1;
      Promise.resolve()
        .then(() => fetchAsset(job.id))
        .then((answer) => { reads += 1; job.resolve(store(job.id, answer)); })
        .catch((error) => job.reject(error))
        .finally(() => { active -= 1; inflight.delete(job.id); pump(); });
    }
  };

  function store(id, answer) {
    const found = answer?.found === true;
    const parsed = found ? parseRasterDataUrl(answer?.data) : null;
    if (found && !parsed) refused += 1;
    const size = Number.isSafeInteger(answer?.size) && answer.size >= 0 ? answer.size : (parsed?.bytes || 0);
    const entry = Object.freeze({ found: Boolean(found && parsed), ...(parsed ? { src: answer.data } : {}), size, fetchedAt: now() });
    if (entries.size >= maxEntries && !entries.has(id)) entries.delete(entries.keys().next().value);
    entries.set(id, entry);
    return entry;
  }

  return {
    peek: (id) => entries.get(id) || null,
    isFresh: (id) => { const entry = entries.get(id); return Boolean(entry) && now() - entry.fetchedAt < ttlMs; },
    load(id, { force = false } = {}) {
      const key = String(id || '');
      if (!key || typeof fetchAsset !== 'function') return Promise.resolve(null);
      const entry = entries.get(key);
      if (!force && entry && now() - entry.fetchedAt < ttlMs) return Promise.resolve(entry);
      if (inflight.has(key)) return inflight.get(key);
      const promise = new Promise((resolve, reject) => { queue.push({ id: key, resolve, reject }); });
      inflight.set(key, promise);
      pump();
      return promise;
    },
    set: (id, answer) => store(String(id || ''), answer),
    invalidate: (id) => { entries.delete(String(id || '')); },
    clear: () => { entries.clear(); },
    stats: () => ({ entries: entries.size, active, queued: queue.length, reads, refused }),
  };
}

function peekAsset(cache, id) {
  if (!cache || !id) return null;
  const entry = typeof cache.peek === 'function' ? cache.peek(id) : (typeof cache.get === 'function' ? cache.get(id) : cache[id]);
  if (!entry || typeof entry !== 'object') return null;
  if (entry.found === false) return { found: false };
  const src = typeof entry.src === 'string' ? entry.src : (typeof entry.data === 'string' ? entry.data : '');
  const parsed = parseRasterDataUrl(src);
  if (!parsed) return null;
  const size = Number.isSafeInteger(entry.size) && entry.size >= 0 ? entry.size : parsed.bytes;
  return { found: true, src, size };
}

// ---------------------------------------------------------------------------------------------------------------
// resolvePicture (DESIGN-3 §3.2)

/**
 * The picture record for a roster row (profiles.list row, team agent, or chat-core roster entry), from the shared
 * asset cache (`createAssetCache`, a Map of entries, or a plain object). Precedence:
 *   1. `has_avatar` and the asset in the cache → `image` (or `monogram` when Capiz's recipe says the asset is its
 *      monogram and the sizes agree; `src` is the asset). While the asset isn't loaded: a Capiz monogram is drawn from
 *      its recipe; otherwise the lower levels show with `pendingAsset: true` (the caller loads the asset and repaints).
 *   2. a legacy shape from another Hermes app → `legacy-shape` { shape, color }.
 *   3. the Hermes face from the shown name (else display name, else id) → `face` { faceSeed, src, tint }.
 *   4. the generator failed → `fallback` { hue, initials }.
 * A pet set by another app is never fetched (precedence continues at 3; `pet: true` tells the card).
 */
export function resolvePicture(row, assetCache = null, { faceGenerator } = {}) {
  const id = profileIdOf(row);
  const name = shownNameOf(row) || id;
  const hue = autoHue(id || name).id;
  const bots = botsMetaOf(row);
  const recipe = parseStudioRecipe(row?.ui_meta);
  const pet = hasPet(bots);
  let pendingAsset = false;
  if (row?.has_avatar === true) {
    const asset = peekAsset(assetCache, id);
    const studioMonogram = recipe?.kind === 'monogram'
      && (!asset?.found || recipe.bytes === undefined || asset.size === recipe.bytes);
    if (studioMonogram && asset?.found !== false) {
      return {
        kind: 'monogram',
        hue: recipe.hue || hue,
        ...(recipe.mark ? { mark: recipe.mark } : {}),
        initials: recipe.initials || initialsFor(name),
        ...(asset?.found ? { src: asset.src } : { pendingAsset: true }),
      };
    }
    if (asset?.found) return { kind: 'image', src: asset.src };
    if (!asset) pendingAsset = true;
  }
  const pending = pendingAsset ? { pendingAsset: true } : {};
  const legacy = parseLegacyShape(bots);
  if (legacy) return { kind: 'legacy-shape', shape: legacy.shape, color: legacy.color, ...pending };
  const face = faceImage(name, faceGenerator ? { generator: faceGenerator } : undefined);
  if (face) return { kind: 'face', faceSeed: name, src: face.src, tint: face.tint, ...(pet ? { pet: true } : {}), ...pending };
  return { kind: 'fallback', hue, initials: initialsFor(name), ...(pet ? { pet: true } : {}), ...pending };
}

/** An <img> source for any picture record (always `data:` or `blob:`), sized for `size` px. */
export function pictureSrc(record, { size = 96 } = {}) {
  const value = record && typeof record === 'object' ? record : {};
  if ((value.kind === 'image' || value.kind === 'monogram' || value.kind === 'face') && isSafeImageSrc(value.src)) return value.src;
  if (value.kind === 'legacy-shape') {
    const src = legacyShapeDataUrl(value.shape, value.color);
    if (src) return src;
  }
  if (value.kind === 'face' && value.faceSeed) {
    const face = faceImage(value.faceSeed);
    if (face) return face.src;
  }
  return monogramDataUrl({ hue: hueById(value.hue) ? value.hue : HUES[0].id, mark: value.mark, initials: value.initials || '?', size });
}

/** Codes describing a record for the card's polite preview summary (the words live in strings-card.mjs). */
export function describePicture(record) {
  const value = record && typeof record === 'object' ? record : {};
  if (value.kind === 'monogram') return { code: 'monogram', hue: hueById(value.hue)?.name || '', mark: markById(value.mark)?.name || '', initials: value.initials || '' };
  if (value.kind === 'image') return { code: 'picture' };
  if (value.kind === 'legacy-shape') return { code: 'elsewhere' };
  if (value.kind === 'face') return { code: 'face' };
  return { code: 'initials', hue: hueById(value.hue)?.name || '', initials: value.initials || '' };
}
