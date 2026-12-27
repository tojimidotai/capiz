// Capiz, Stage 3 (F2 s3-model): the agent picture pipeline (DESIGN-3 §6.3, §14). Page-side, in WebKit's
// sandboxed content process. No DOM access at import time; the canvas and decoder come from `env` (defaults: the
// page's OffscreenCanvas / createImageBitmap), so node tests run it with stubs.
//
// normalisePicture(input, {crop}):
//   1. refuse SVG and anything that isn't a raster image by its magic bytes (PNG, JPEG, GIF, WebP, HEIC/HEIF);
//      input ≤ 25 MB; the header's size ≤ 16,384 px per side and ≤ 40 megapixels, read BEFORE any decode;
//   2. decode with createImageBitmap (EXIF orientation honoured; GIF and animated WebP give their first frame);
//   3. crop to a square (the user's crop, else the centre), scale to 512 × 512, export PNG: re-encoding drops all
//      metadata, GPS included. Over 1.8 MB: WebP at 0.9 (or JPEG at 0.9 where WebKit can't encode WebP);
//   4. the output's container is parsed and every chunk outside the keep list is removed (PNG: IHDR, PLTE, IDAT, IEND,
//      sRGB; WebP: no EXIF / XMP; JPEG: no APPn but JFIF, no comments), so no metadata survives whatever the encoder does.
// renderMonogramPng({hue, mark, initials}): the §3.4 monogram drawn on the same 512 px canvas.
// Results: `{ ok: true, dataUrl, mime, bytes, width, height }` or `{ ok: false, code }` with code in PICTURE_ERRORS.

import { HUES, hueById, markInner, cleanInitials } from './identity.mjs';
import { graphemes } from '../../lib/team-model.mjs';

export const PICTURE_LIMITS = Object.freeze({
  maxBytes: 25 * 1024 * 1024,
  maxSide: 16384,
  maxPixels: 40_000_000,
  outSize: 512,
  pngMax: 1_800_000,
  hermesMax: 2_000_000,
});

/** Error codes (the card maps them to copy: too_large → "This picture is larger than 25 MB.", svg → "SVG pictures
 *  aren't supported.", every other → "Capiz can't read this picture."; output_too_large mirrors Hermes' 4069). */
export const PICTURE_ERRORS = Object.freeze(['empty', 'too_large', 'svg', 'not_image', 'unreadable', 'too_many_pixels', 'decode_failed', 'encode_failed', 'output_too_large', 'unavailable']);

// ---------------------------------------------------------------------------------------------------------------
// Bytes and headers

function u8(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return new Uint8Array(0);
}

const be16 = (b, o) => (b[o] << 8) | b[o + 1];
const be32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const le16 = (b, o) => b[o] | (b[o + 1] << 8);
const le24 = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'avif', 'avis']);

/** The container by magic bytes: png, jpeg, gif, webp, heic, svg (markup), or unknown. */
export function sniffImage(input) {
  const b = u8(input);
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b[4] === 0x0D && b[5] === 0x0A && b[6] === 0x1A && b[7] === 0x0A) return 'png';
  if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpeg';
  if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return 'gif';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp' && HEIF_BRANDS.has(ascii(b, 8, 4))) return 'heic';
  const head = new TextDecoder('utf-8', { fatal: false }).decode(b.subarray(0, Math.min(b.length, 1024))).replace(/^\uFEFF/, '').trimStart().toLowerCase();
  if (head.startsWith('<') && (head.includes('<svg') || head.startsWith('<?xml') || head.startsWith('<!doctype'))) return 'svg';
  return 'unknown';
}

function jpegHeader(b) {
  let orientation = 1;
  let o = 2;
  while (o + 4 <= b.length) {
    if (b[o] !== 0xFF) { o += 1; continue; }
    const marker = b[o + 1];
    if (marker === 0xFF) { o += 1; continue; }
    if (marker === 0xD8 || (marker >= 0xD0 && marker <= 0xD7) || marker === 0x01) { o += 2; continue; }
    if (marker === 0xD9 || marker === 0xDA) break;
    const length = be16(b, o + 2);
    if (length < 2 || o + 2 + length > b.length) break;
    if (marker === 0xE1 && ascii(b, o + 4, 4) === 'Exif') orientation = exifOrientation(b, o + 10, o + 2 + length) || orientation;
    const sof = marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC;
    if (sof && length >= 7) return { width: be16(b, o + 7), height: be16(b, o + 5), orientation };
    o += 2 + length;
  }
  return null;
}

function exifOrientation(b, start, end) {
  if (start + 8 > end) return 0;
  const little = b[start] === 0x49 && b[start + 1] === 0x49;
  const r16 = (o) => (little ? le16(b, o) : be16(b, o));
  const r32 = (o) => (little ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + (b[o + 3] << 24 >>> 0) : be32(b, o));
  const ifd = start + r32(start + 4);
  if (ifd + 2 > end) return 0;
  const count = Math.min(r16(ifd), 256);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) break;
    if (r16(entry) === 0x0112) {
      const value = r16(entry + 8);
      return value >= 1 && value <= 8 ? value : 0;
    }
  }
  return 0;
}

function webpHeader(b) {
  const kind = ascii(b, 12, 4);
  if (kind === 'VP8X' && b.length >= 30) return { width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
  if (kind === 'VP8 ' && b.length >= 30) return { width: le16(b, 26) & 0x3FFF, height: le16(b, 28) & 0x3FFF };
  if (kind === 'VP8L' && b.length >= 25) {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return { width: (bits & 0x3FFF) + 1, height: ((bits >>> 14) & 0x3FFF) + 1 };
  }
  return null;
}

function heifHeader(b) {
  // Every image item carries an 'ispe' (image spatial extents) property; take the largest (a grid's full size).
  let width = 0;
  let height = 0;
  const limit = Math.min(b.length, 4 * 1024 * 1024);
  for (let o = 4; o + 16 <= limit; o += 1) {
    if (b[o] !== 0x69 || b[o + 1] !== 0x73 || b[o + 2] !== 0x70 || b[o + 3] !== 0x65) continue; // 'ispe'
    const w = be32(b, o + 8);
    const h = be32(b, o + 12);
    if (w * h > width * height) { width = w; height = h; }
  }
  return width && height ? { width, height } : null;
}

/** `{ type, width, height, orientation }` from the header alone (no decode), or `{ type }` when unreadable. */
export function readImageHeader(input) {
  const b = u8(input);
  const type = sniffImage(b);
  let dims = null;
  if (type === 'png' && b.length >= 24 && ascii(b, 12, 4) === 'IHDR') dims = { width: be32(b, 16), height: be32(b, 20) };
  else if (type === 'gif' && b.length >= 10) dims = { width: le16(b, 6), height: le16(b, 8) };
  else if (type === 'jpeg') dims = jpegHeader(b);
  else if (type === 'webp') dims = webpHeader(b);
  else if (type === 'heic') dims = heifHeader(b);
  return dims ? { type, orientation: 1, ...dims } : { type };
}

/** The input checks of step 1 → `{ ok: true, type, width, height, orientation }` or `{ ok: false, code }`. */
export function checkPictureInput(input) {
  const b = u8(input);
  if (!b.length) return { ok: false, code: 'empty' };
  if (b.length > PICTURE_LIMITS.maxBytes) return { ok: false, code: 'too_large' };
  const header = readImageHeader(b);
  if (header.type === 'svg') return { ok: false, code: 'svg' };
  if (header.type === 'unknown') return { ok: false, code: 'not_image' };
  if (!(header.width > 0 && header.height > 0)) return { ok: false, code: 'unreadable' };
  if (header.width > PICTURE_LIMITS.maxSide || header.height > PICTURE_LIMITS.maxSide || header.width * header.height > PICTURE_LIMITS.maxPixels) {
    return { ok: false, code: 'too_many_pixels' };
  }
  return { ok: true, ...header };
}

// ---------------------------------------------------------------------------------------------------------------
// Containers: keep lists

/** PNG chunks → `[{ type, offset, length }]` (offset of the length field; length of the data). Stops at IEND. */
export function pngChunks(input) {
  const b = u8(input);
  const out = [];
  let o = 8;
  while (o + 12 <= b.length) {
    const length = be32(b, o);
    const type = ascii(b, o + 4, 4);
    if (o + 12 + length > b.length) break;
    out.push({ type, offset: o, length });
    o += 12 + length;
    if (type === 'IEND') break;
  }
  return out;
}

export const PNG_KEEP = Object.freeze(['IHDR', 'PLTE', 'IDAT', 'IEND', 'sRGB']);

/** The PNG with only the chunks in `keep` (each chunk keeps its own CRC). Null when it isn't a whole PNG. */
export function stripPngChunks(input, keep = PNG_KEEP) {
  const b = u8(input);
  if (sniffImage(b) !== 'png') return null;
  const chunks = pngChunks(b);
  if (!chunks.length || chunks[0].type !== 'IHDR' || chunks[chunks.length - 1].type !== 'IEND') return null;
  const kept = chunks.filter((chunk) => keep.includes(chunk.type));
  const total = 8 + kept.reduce((sum, chunk) => sum + 12 + chunk.length, 0);
  const out = new Uint8Array(total);
  out.set(b.subarray(0, 8), 0);
  let o = 8;
  for (const chunk of kept) {
    out.set(b.subarray(chunk.offset, chunk.offset + 12 + chunk.length), o);
    o += 12 + chunk.length;
  }
  return out;
}

/** WebP (RIFF) chunks → `[{ type, offset, length }]`. */
export function webpChunks(input) {
  const b = u8(input);
  const out = [];
  let o = 12;
  while (o + 8 <= b.length) {
    const type = ascii(b, o, 4);
    const length = le16(b, o + 4) + (le16(b, o + 6) * 65536);
    if (o + 8 + length > b.length) break;
    out.push({ type, offset: o, length });
    o += 8 + length + (length & 1);
  }
  return out;
}

/** The WebP without EXIF and XMP chunks (VP8X flags cleared to match). Null when it isn't a whole WebP. */
export function stripWebpMetadata(input) {
  const b = u8(input);
  if (sniffImage(b) !== 'webp') return null;
  const chunks = webpChunks(b).filter((chunk) => chunk.type !== 'EXIF' && chunk.type !== 'XMP ');
  if (!chunks.length) return null;
  const parts = chunks.map((chunk) => b.slice(chunk.offset, chunk.offset + 8 + chunk.length + (chunk.length & 1)));
  for (const part of parts) if (ascii(part, 0, 4) === 'VP8X') part[8] &= ~0x0C; // EXIF (0x08) and XMP (0x04) flags
  const size = 4 + parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(8 + size);
  out.set([0x52, 0x49, 0x46, 0x46, size & 255, (size >> 8) & 255, (size >> 16) & 255, (size >>> 24) & 255, 0x57, 0x45, 0x42, 0x50], 0);
  let o = 12;
  for (const part of parts) { out.set(part, o); o += part.length; }
  return out;
}

/** The JPEG without APP1-APP15 and COM segments (APP0 JFIF kept). Null when it isn't a JPEG. */
export function stripJpegMetadata(input) {
  const b = u8(input);
  if (sniffImage(b) !== 'jpeg') return null;
  const parts = [b.subarray(0, 2)];
  let o = 2;
  while (o + 4 <= b.length) {
    if (b[o] !== 0xFF) return null;
    const marker = b[o + 1];
    if (marker === 0xDA) { parts.push(b.subarray(o)); break; }
    const length = be16(b, o + 2);
    if (length < 2 || o + 2 + length > b.length) return null;
    const drop = (marker >= 0xE1 && marker <= 0xEF) || marker === 0xFE;
    if (!drop) parts.push(b.subarray(o, o + 2 + length));
    o += 2 + length;
  }
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let p = 0;
  for (const part of parts) { out.set(part, p); p += part.length; }
  return out;
}

/** base64 of bytes, in slices (no call-stack limit on big arrays). */
export function toBase64(input) {
  const b = u8(input);
  let text = '';
  for (let o = 0; o < b.length; o += 0x8000) text += String.fromCharCode(...b.subarray(o, o + 0x8000));
  return btoa(text);
}

// ---------------------------------------------------------------------------------------------------------------
// Crop

/**
 * The square to cut from an image of `width × height` (after orientation): `crop` = `{ x, y, side }` in source pixels
 * (clamped inside), or `{ zoom, panX, panY }` (zoom ≥ 1; pan −1…1 moves across the slack), or nothing (the centre).
 */
export function cropRect({ width, height } = {}, crop = null) {
  const w = Math.max(1, Math.floor(Number(width) || 1));
  const h = Math.max(1, Math.floor(Number(height) || 1));
  const full = Math.min(w, h);
  if (crop && Number.isFinite(crop.side)) {
    const side = Math.max(1, Math.min(full, Math.floor(crop.side)));
    const x = Math.min(w - side, Math.max(0, Math.floor(Number(crop.x) || 0)));
    const y = Math.min(h - side, Math.max(0, Math.floor(Number(crop.y) || 0)));
    return { x, y, side };
  }
  const zoom = Math.min(16, Math.max(1, Number(crop?.zoom) || 1));
  const side = Math.max(1, Math.floor(full / zoom));
  const panX = Math.min(1, Math.max(-1, Number(crop?.panX) || 0));
  const panY = Math.min(1, Math.max(-1, Number(crop?.panY) || 0));
  const x = Math.round(((w - side) / 2) * (1 + panX));
  const y = Math.round(((h - side) / 2) * (1 + panY));
  return { x: Math.min(w - side, Math.max(0, x)), y: Math.min(h - side, Math.max(0, y)), side };
}

// ---------------------------------------------------------------------------------------------------------------
// Environment (page defaults; tests inject stubs)

function defaultEnv() {
  const g = globalThis;
  return {
    createImageBitmap: typeof g.createImageBitmap === 'function' ? g.createImageBitmap.bind(g) : null,
    createCanvas(width, height) {
      if (typeof g.OffscreenCanvas === 'function') {
        const canvas = new g.OffscreenCanvas(width, height);
        return { canvas, getContext: (kind) => canvas.getContext(kind), toBlob: (type, quality) => canvas.convertToBlob({ type, quality }) };
      }
      const canvas = g.document?.createElement?.('canvas');
      if (!canvas) return null;
      canvas.width = width;
      canvas.height = height;
      return { canvas, getContext: (kind) => canvas.getContext(kind), toBlob: (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality)) };
    },
    Path2D: typeof g.Path2D === 'function' ? g.Path2D : null,
    Blob: typeof g.Blob === 'function' ? g.Blob : null,
  };
}

async function bytesOf(input) {
  if (!input) return new Uint8Array(0);
  if (typeof input.arrayBuffer === 'function') {
    if (Number(input.size) > PICTURE_LIMITS.maxBytes) return { tooLarge: true };
    return new Uint8Array(await input.arrayBuffer());
  }
  return u8(input);
}

async function blobBytes(blob) {
  if (!blob) return null;
  if (blob instanceof Uint8Array || blob instanceof ArrayBuffer) return u8(blob);
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return null;
}

/** Export the canvas: PNG (≤ 1.8 MB), else WebP 0.9, else JPEG 0.9; metadata stripped; ≤ 2 MB. */
async function exportCanvas(surface) {
  const attempts = [['image/png', undefined, 'png'], ['image/webp', 0.9, 'webp'], ['image/jpeg', 0.9, 'jpeg']];
  for (const [type, quality, expect] of attempts) {
    let bytes = null;
    try { bytes = await blobBytes(await surface.toBlob(type, quality)); } catch { bytes = null; }
    if (!bytes || sniffImage(bytes) !== expect) continue; // WebKit answers PNG to a WebP request: try the next format
    const clean = expect === 'png' ? stripPngChunks(bytes) : expect === 'webp' ? stripWebpMetadata(bytes) : stripJpegMetadata(bytes);
    if (!clean) continue;
    const limit = expect === 'png' ? PICTURE_LIMITS.pngMax : PICTURE_LIMITS.hermesMax;
    if (clean.length > limit) continue;
    const mime = `image/${expect}`;
    return { ok: true, mime, bytes: clean.length, data: clean, dataUrl: `data:${mime};base64,${toBase64(clean)}`, width: PICTURE_LIMITS.outSize, height: PICTURE_LIMITS.outSize };
  }
  return { ok: false, code: 'output_too_large' };
}

async function decode(env, blob) {
  try {
    return await env.createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch (error) {
    if (error?.name !== 'TypeError') throw error;
    return env.createImageBitmap(blob);
  }
}

/**
 * Steps 1-4 for a File / Blob / bytes. `crop` per `cropRect`. → `{ ok: true, dataUrl, mime, bytes, width, height,
 * data }` or `{ ok: false, code }`. Never throws.
 */
export async function normalisePicture(input, { crop = null, env = defaultEnv() } = {}) {
  try {
    const bytes = await bytesOf(input);
    if (bytes?.tooLarge) return { ok: false, code: 'too_large' };
    const checked = checkPictureInput(bytes);
    if (!checked.ok) return checked;
    if (!env?.createImageBitmap || !env?.createCanvas || !env?.Blob) return { ok: false, code: 'unavailable' };
    const typeName = checked.type === 'heic' ? 'image/heic' : `image/${checked.type}`;
    let bitmap;
    try { bitmap = await decode(env, new env.Blob([bytes], { type: typeName })); } catch { return { ok: false, code: 'decode_failed' }; }
    try {
      const width = Number(bitmap?.width) || 0;
      const height = Number(bitmap?.height) || 0;
      if (!(width > 0 && height > 0)) return { ok: false, code: 'decode_failed' };
      if (width > PICTURE_LIMITS.maxSide || height > PICTURE_LIMITS.maxSide || width * height > PICTURE_LIMITS.maxPixels) return { ok: false, code: 'too_many_pixels' };
      const size = PICTURE_LIMITS.outSize;
      const surface = env.createCanvas(size, size);
      const context = surface?.getContext('2d');
      if (!context) return { ok: false, code: 'unavailable' };
      const { x, y, side } = cropRect({ width, height }, crop);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, x, y, side, side, 0, 0, size, size);
      return await exportCanvas(surface);
    } finally {
      try { bitmap?.close?.(); } catch { /* already closed */ }
    }
  } catch {
    return { ok: false, code: 'encode_failed' };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Monogram PNG (DESIGN-3 §3.4, §6.3 step 4)

const NUM = /-?\d*\.?\d+(?:e-?\d+)?/gi;
const nums = (text) => (String(text || '').match(NUM) || []).map(Number);
const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1];

/** A Path2D from icon inner markup (path, circle, ellipse, rect, line, polyline, polygon); null without Path2D. */
export function iconPath(inner, Path2DImpl) {
  if (typeof Path2DImpl !== 'function') return null;
  const path = new Path2DImpl();
  for (const [tag, name] of String(inner || '').matchAll(/<(path|circle|ellipse|rect|line|polyline|polygon)\b[^>]*>/gi)) {
    const kind = name.toLowerCase();
    const n = (key) => Number(attr(tag, key) || 0);
    if (kind === 'path') { const d = attr(tag, 'd'); if (d) path.addPath(new Path2DImpl(d)); }
    else if (kind === 'circle') { path.moveTo(n('cx') + n('r'), n('cy')); path.arc(n('cx'), n('cy'), n('r'), 0, Math.PI * 2); }
    else if (kind === 'ellipse') { path.moveTo(n('cx') + n('rx'), n('cy')); path.ellipse(n('cx'), n('cy'), n('rx'), n('ry'), 0, 0, Math.PI * 2); }
    else if (kind === 'rect') {
      const [x, y, w, h] = [n('x'), n('y'), n('width'), n('height')];
      const r = Math.min(n('rx') || n('ry'), w / 2, h / 2);
      if (r > 0 && typeof path.roundRect === 'function') path.roundRect(x, y, w, h, r); else path.rect(x, y, w, h);
    } else if (kind === 'line') { path.moveTo(n('x1'), n('y1')); path.lineTo(n('x2'), n('y2')); }
    else {
      const points = nums(attr(tag, 'points'));
      for (let i = 0; i + 1 < points.length; i += 2) (i ? path.lineTo : path.moveTo).call(path, points[i], points[i + 1]);
      if (kind === 'polygon') path.closePath();
    }
  }
  return path;
}

/** Draw the monogram on a 2D context of `size` px (full-bleed square; the disc details sit on the inscribed circle). */
export function drawMonogram(context, { hue, mark, initials = '', size = PICTURE_LIMITS.outSize } = {}, { Path2D: Path2DImpl } = {}) {
  const h = hueById(hue) || HUES[0];
  const s = size;
  const gradient = context.createLinearGradient(0, 0, s, s);
  gradient.addColorStop(0, h.top);
  gradient.addColorStop(1, h.bottom);
  context.fillStyle = gradient;
  context.fillRect(0, 0, s, s);
  const line = Math.max(1, s / 56);
  const r = s / 2 - line / 2;
  context.lineCap = 'round';
  context.globalAlpha = 0.6;
  context.strokeStyle = h.rim;
  context.lineWidth = line;
  context.beginPath();
  context.arc(s / 2, s / 2, r, Math.PI * (7 / 6), Math.PI * (11 / 6));
  context.stroke();
  context.globalAlpha = 0.14;
  context.strokeStyle = '#FFFFFF';
  context.beginPath();
  context.arc(s / 2, s / 2, r, 0, Math.PI * 2);
  context.stroke();
  context.globalAlpha = 1;
  const inner = mark ? markInner(mark) : '';
  const glyph = inner ? iconPath(inner, Path2DImpl) : null;
  if (glyph) {
    const scale = (s * 0.5) / 16;
    context.save();
    context.translate(s * 0.25, s * 0.25);
    context.scale(scale, scale);
    context.strokeStyle = h.mark;
    context.lineWidth = Math.max(1.4, s * 0.045) / scale;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.stroke(glyph);
    context.restore();
    return 'mark';
  }
  const text = graphemes(cleanInitials(initials) || '?').join('');
  context.fillStyle = h.mark;
  context.font = `700 ${Math.round(s * 0.42)}px ui-rounded, "SF Pro Rounded", -apple-system, BlinkMacSystemFont, system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, s / 2, s / 2 + s * 0.015);
  return 'initials';
}

/** The monogram as a clean 512 px PNG → the same result shape as `normalisePicture`. Never throws. */
export async function renderMonogramPng(recipe = {}, { env = defaultEnv() } = {}) {
  try {
    const size = PICTURE_LIMITS.outSize;
    const surface = env?.createCanvas?.(size, size);
    const context = surface?.getContext('2d');
    if (!context) return { ok: false, code: 'unavailable' };
    const drew = drawMonogram(context, { ...recipe, size }, { Path2D: env.Path2D });
    const result = await exportCanvas(surface);
    return result.ok ? { ...result, drew } : result;
  } catch {
    return { ok: false, code: 'encode_failed' };
  }
}
