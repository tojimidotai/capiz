// F2 s3-model: studio/team/picture.mjs (magic bytes, header caps before decode, EXIF/GPS never survives, PNG → WebP →
// JPEG fallback, crop, monogram render) with a stubbed canvas and decoder. The real WebKit run is the harness flow
// (tests/stage3/s3-model/harness/picture-flow.js). Run: node --test <dir>
import test from 'node:test';
import assert from 'node:assert/strict';
import * as pic from '../../../../Capiz/Web/studio/team/picture.mjs';

// ---------- byte builders ----------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes) => { let c = 0xFFFFFFFF; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const ascii = (s) => Array.from(s, (c) => c.charCodeAt(0));
function chunk(type, data = []) { const body = [...ascii(type), ...data]; return [...be32(data.length), ...body, ...be32(crc32(body))]; }
function png(width, height, extra = []) {
  const ihdr = [...be32(width), ...be32(height), 8, 6, 0, 0, 0];
  return new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, ...chunk('IHDR', ihdr), ...extra.flatMap(([t, d]) => chunk(t, d)), ...chunk('IDAT', [1, 2, 3, 4]), ...chunk('IEND')]);
}
// A JPEG header with an EXIF APP1 (big endian TIFF: Orientation = 6 and a GPS IFD with a latitude), SOF0 width × height.
function exifGpsJpeg(width = 300, height = 200, orientation = 6) {
  const tiff = [...ascii('MM'), 0, 42, ...be32(8),
    0, 2, // IFD0: 2 entries
    0x01, 0x12, 0, 3, ...be32(1), 0, orientation, 0, 0, // Orientation SHORT
    0x88, 0x25, 0, 4, ...be32(1), ...be32(38), // GPS IFD pointer LONG → offset 38
    ...be32(0),
    0, 1, 0x00, 0x02, 0, 5, ...be32(3), ...be32(56), ...be32(0), // GPS IFD: GPSLatitude RATIONAL×3 at 56
    ...be32(52), ...be32(1), ...be32(31), ...be32(1), ...be32(12), ...be32(1)];
  const app1 = [...ascii('Exif'), 0, 0, ...tiff];
  const sof = [8, (height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([0xFF, 0xD8, 0xFF, 0xE1, ...[(app1.length + 2) >> 8, (app1.length + 2) & 255], ...app1,
    0xFF, 0xC0, ...[(sof.length + 2) >> 8, (sof.length + 2) & 255], ...sof, 0xFF, 0xDA, 0, 2, 0xFF, 0xD9]);
}
function riff(chunks) {
  const body = chunks.flatMap(([type, data]) => { const pad = data.length & 1 ? [0] : []; const n = data.length; return [...ascii(type), n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255, ...data, ...pad]; });
  const size = 4 + body.length;
  return new Uint8Array([...ascii('RIFF'), size & 255, (size >> 8) & 255, (size >> 16) & 255, (size >>> 24) & 255, ...ascii('WEBP'), ...body]);
}
const vp8x = (w, h, flags) => [flags, 0, 0, 0, (w - 1) & 255, ((w - 1) >> 8) & 255, ((w - 1) >> 16) & 255, (h - 1) & 255, ((h - 1) >> 8) & 255, ((h - 1) >> 16) & 255];

// ---------- stub environment ----------
function stubEnv({ outputs = {}, bitmap = { width: 200, height: 300 }, decodeError = null } = {}) {
  const calls = { decode: 0, draw: [], exports: [] };
  const env = {
    Blob: class { constructor(parts, opts) { this.parts = parts; this.type = opts?.type; } },
    Path2D: null,
    async createImageBitmap() { calls.decode += 1; if (decodeError) throw decodeError; return { ...bitmap, close() { calls.closed = true; } }; },
    createCanvas(w, h) {
      const context = new Proxy({ drawImage: (...args) => calls.draw.push(args), fillText: (...args) => { calls.text = args; }, createLinearGradient: () => ({ addColorStop() {} }) }, { get: (target, key) => (key in target ? target[key] : () => {}), set: () => true });
      return { w, h, getContext: () => context, toBlob: async (type, quality) => { calls.exports.push([type, quality]); const out = outputs[type]; return out ? { arrayBuffer: async () => out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) } : null; } };
    },
  };
  return { env, calls };
}

test('magic bytes: SVG (even renamed .png) and non-images refused; rasters recognised', () => {
  const svg = new TextEncoder().encode('\uFEFF  <?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>');
  assert.equal(pic.sniffImage(svg), 'svg');
  assert.deepEqual(pic.checkPictureInput(svg), { ok: false, code: 'svg' });
  assert.deepEqual(pic.checkPictureInput(new TextEncoder().encode('%PDF-1.7')), { ok: false, code: 'not_image' });
  assert.deepEqual(pic.checkPictureInput(new Uint8Array(0)), { ok: false, code: 'empty' });
  assert.equal(pic.sniffImage(png(4, 4)), 'png');
  assert.equal(pic.sniffImage(exifGpsJpeg()), 'jpeg');
  assert.equal(pic.sniffImage(new Uint8Array([...ascii('GIF89a'), 10, 0, 20, 0])), 'gif');
  assert.equal(pic.sniffImage(riff([['VP8X', vp8x(10, 20, 0)]])), 'webp');
  assert.equal(pic.sniffImage(new Uint8Array([0, 0, 0, 24, ...ascii('ftypheic'), 0, 0, 0, 0])), 'heic');
});

test('headers read without decoding: PNG, GIF, JPEG (+EXIF orientation), WebP, HEIC ispe', () => {
  assert.deepEqual(pic.readImageHeader(png(640, 480)), { type: 'png', orientation: 1, width: 640, height: 480 });
  assert.deepEqual(pic.readImageHeader(new Uint8Array([...ascii('GIF89a'), 10, 0, 20, 0])), { type: 'gif', orientation: 1, width: 10, height: 20 });
  assert.deepEqual(pic.readImageHeader(exifGpsJpeg(300, 200, 6)), { type: 'jpeg', orientation: 6, width: 300, height: 200 });
  assert.deepEqual(pic.readImageHeader(riff([['VP8X', vp8x(1000, 700, 0)]])), { type: 'webp', orientation: 1, width: 1000, height: 700 });
  const heic = new Uint8Array([0, 0, 0, 24, ...ascii('ftypheic'), 0, 0, 0, 0, 0, 0, 0, 20, ...ascii('ispe'), 0, 0, 0, 0, ...be32(4032), ...be32(3024)]);
  assert.deepEqual(pic.readImageHeader(heic), { type: 'heic', orientation: 1, width: 4032, height: 3024 });
});

test('decompression bombs: a 20,000 × 20,000 header (and > 40 MP) is refused before any decode', async () => {
  const { env, calls } = stubEnv();
  assert.deepEqual(await pic.normalisePicture(png(20000, 20000), { env }), { ok: false, code: 'too_many_pixels' });
  assert.deepEqual(await pic.normalisePicture(png(8000, 6000), { env }), { ok: false, code: 'too_many_pixels' }, '48 MP');
  assert.deepEqual(await pic.normalisePicture(exifGpsJpeg(16385, 10), { env }), { ok: false, code: 'too_many_pixels' });
  assert.equal(calls.decode, 0);
  const big = { size: 26 * 1024 * 1024, arrayBuffer: async () => { throw new Error('must not be read'); } };
  assert.deepEqual(await pic.normalisePicture(big, { env }), { ok: false, code: 'too_large' });
  assert.deepEqual(pic.checkPictureInput(new Uint8Array(pic.PICTURE_LIMITS.maxBytes + 1)), { ok: false, code: 'too_large' });
  const header = png(100, 100);
  const { env: liar } = stubEnv({ bitmap: { width: 20000, height: 20000 }, outputs: { 'image/png': png(512, 512) } });
  assert.deepEqual(await pic.normalisePicture(header, { env: liar }), { ok: false, code: 'too_many_pixels' }, 'decoded size checked too');
});

test('EXIF-GPS JPEG → output PNG chunks are only IHDR/IDAT/IEND (+sRGB), even if the encoder adds metadata', async () => {
  const leaky = png(512, 512, [['sRGB', [0]], ['eXIf', ascii('MM\0*GPS 52/1 31/1 12/1')], ['tEXt', ascii('Comment\0GPS 52.5')], ['iTXt', ascii('XML:com.adobe.xmp\0\0\0\0\0<x/>')], ['tIME', [7, 234, 12, 22, 17, 0, 0]], ['gAMA', [0, 0, 177, 143]]]);
  const { env, calls } = stubEnv({ outputs: { 'image/png': leaky } });
  const out = await pic.normalisePicture(exifGpsJpeg(300, 200, 6), { env });
  assert.equal(out.ok, true);
  assert.equal(out.mime, 'image/png');
  assert.deepEqual(pic.pngChunks(out.data).map((c) => c.type), ['IHDR', 'sRGB', 'IDAT', 'IEND']);
  assert.ok(!Buffer.from(out.data).includes('GPS'), 'no GPS text anywhere');
  assert.ok(!Buffer.from(out.data).includes('Exif') && !Buffer.from(out.data).includes('xmp'));
  assert.match(out.dataUrl, /^data:image\/png;base64,/);
  assert.equal(out.width, 512);
  assert.equal(calls.decode, 1);
  assert.equal(calls.closed, true, 'bitmap closed');
  const [, sx, sy, sw, sh, dx, dy, dw, dh] = calls.draw[0];
  assert.deepEqual([sx, sy, sw, sh, dx, dy, dw, dh], [0, 50, 200, 200, 0, 0, 512, 512], 'centre square of the oriented 200 × 300 bitmap');
});

test('over 1.8 MB: WebP at 0.9 (EXIF/XMP chunks removed); WebKit answering PNG to WebP falls back to JPEG 0.9', async () => {
  const webp = riff([['VP8X', vp8x(512, 512, 0x0C)], ['VP8 ', new Array(30).fill(0)], ['EXIF', ascii('MM\0*GPS')], ['XMP ', ascii('<x:xmpmeta/>')]]);
  // A clean PNG over 1.8 MB (metadata stripping can't bring it under the limit).
  const bigIdat = png(512, 512, []);
  const pngTooBig = new Uint8Array([...bigIdat.slice(0, 33), ...chunk('IDAT', new Array(1_850_000).fill(7)), ...chunk('IEND')]);
  const { env: env2, calls: calls2 } = stubEnv({ outputs: { 'image/png': pngTooBig, 'image/webp': webp } });
  const out = await pic.normalisePicture(png(800, 600), { env: env2 });
  assert.equal(out.ok, true);
  assert.equal(out.mime, 'image/webp');
  assert.deepEqual(calls2.exports.map(([t, q]) => [t, q]), [['image/png', undefined], ['image/webp', 0.9]]);
  assert.deepEqual(pic.webpChunks(out.data).map((c) => c.type), ['VP8X', 'VP8 ']);
  assert.equal(out.data[20] & 0x0C, 0, 'VP8X EXIF/XMP flags cleared');
  // Safari: convertToBlob({type:'image/webp'}) answers PNG → JPEG with APP1 stripped.
  const jpeg = exifGpsJpeg(512, 512, 1);
  const { env: env3, calls: calls3 } = stubEnv({ outputs: { 'image/png': pngTooBig, 'image/webp': pngTooBig, 'image/jpeg': jpeg } });
  const viaJpeg = await pic.normalisePicture(png(800, 600), { env: env3 });
  assert.equal(viaJpeg.mime, 'image/jpeg');
  assert.deepEqual(calls3.exports.map(([t]) => t), ['image/png', 'image/webp', 'image/jpeg']);
  assert.ok(!Buffer.from(viaJpeg.data).includes('Exif'), 'APP1 removed');
  assert.equal(pic.readImageHeader(viaJpeg.data).width, 512);
});

test('decode failure, missing canvas, odd inputs never throw', async () => {
  const { env } = stubEnv({ decodeError: new Error('bad') });
  assert.deepEqual(await pic.normalisePicture(png(10, 10), { env }), { ok: false, code: 'decode_failed' });
  assert.deepEqual(await pic.normalisePicture(png(10, 10), { env: {} }), { ok: false, code: 'unavailable' });
  assert.deepEqual(await pic.normalisePicture(null), { ok: false, code: 'empty' });
  assert.deepEqual(await pic.normalisePicture(new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])), { ok: false, code: 'unreadable' });
  const { env: noOut } = stubEnv({ outputs: {} });
  assert.deepEqual(await pic.normalisePicture(png(10, 10), { env: noOut }), { ok: false, code: 'output_too_large' });
});

test('crop: explicit square clamped; zoom and pan; centre by default', () => {
  assert.deepEqual(pic.cropRect({ width: 300, height: 200 }), { x: 50, y: 0, side: 200 });
  assert.deepEqual(pic.cropRect({ width: 300, height: 200 }, { x: 250, y: -5, side: 500 }), { x: 100, y: 0, side: 200 });
  assert.deepEqual(pic.cropRect({ width: 400, height: 400 }, { zoom: 2 }), { x: 100, y: 100, side: 200 });
  assert.deepEqual(pic.cropRect({ width: 400, height: 400 }, { zoom: 2, panX: 1, panY: -1 }), { x: 200, y: 0, side: 200 });
  assert.deepEqual(pic.cropRect({ width: 400, height: 400 }, { zoom: 99 }), { x: 188, y: 188, side: 25 });
});

test('container strippers: PNG keep list, WebP flags, JPEG APPn/COM', () => {
  const leaky = png(2, 2, [['tEXt', ascii('a\0b')], ['sRGB', [0]], ['iCCP', ascii('x\0\0')]]);
  assert.deepEqual(pic.pngChunks(pic.stripPngChunks(leaky)).map((c) => c.type), ['IHDR', 'sRGB', 'IDAT', 'IEND']);
  assert.equal(pic.stripPngChunks(new Uint8Array([1, 2, 3])), null);
  const jpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 1, 2, 0xFF, 0xFE, 0, 5, 65, 66, 67, 0xFF, 0xED, 0, 3, 9, 0xFF, 0xDA, 0, 2, 0xFF, 0xD9]);
  assert.deepEqual([...pic.stripJpegMetadata(jpeg)], [0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 1, 2, 0xFF, 0xDA, 0, 2, 0xFF, 0xD9]);
  assert.equal(pic.toBase64(new Uint8Array([104, 105])), 'aGk=');
});

test('monogram PNG: drawn on 512 px (initials until F1 registers marks), exported clean', async () => {
  const leaky = png(512, 512, [['tEXt', ascii('Software\0WebKit')]]);
  const { env, calls } = stubEnv({ outputs: { 'image/png': leaky } });
  const out = await pic.renderMonogramPng({ hue: 'teal', initials: 'Bu' }, { env });
  assert.equal(out.ok, true);
  assert.equal(out.drew, 'initials');
  assert.deepEqual(calls.text.slice(0, 1), ['Bu']);
  assert.deepEqual(pic.pngChunks(out.data).map((c) => c.type), ['IHDR', 'IDAT', 'IEND']);
  const evil = await pic.renderMonogramPng({ hue: 'teal', initials: '\u202E<script>' }, { env });
  assert.equal(calls.text[0], '<s', 'initials cleaned to 2 graphemes');
  assert.equal(evil.ok, true);
  assert.deepEqual(await pic.renderMonogramPng({}, { env: {} }), { ok: false, code: 'unavailable' });
});

test('iconPath turns icon markup into one Path2D (path, circle, rect, line, polyline)', () => {
  const ops = [];
  class FakePath { constructor(d) { if (d) ops.push(['d', d]); } addPath() { ops.push(['add']); } moveTo(...a) { ops.push(['M', ...a]); } lineTo(...a) { ops.push(['L', ...a]); } arc() { ops.push(['arc']); } ellipse() { ops.push(['ellipse']); } rect() { ops.push(['rect']); } roundRect() { ops.push(['rrect']); } closePath() { ops.push(['Z']); } }
  pic.iconPath('<path d="M1 1h2"/><circle cx="8" cy="8" r="2"/><rect x="1" y="1" width="4" height="4" rx="1"/><line x1="0" y1="0" x2="3" y2="3"/><polyline points="1,2 3,4 5,6"/><script>x</script>', FakePath);
  assert.deepEqual(ops.map((o) => o[0]), ['d', 'add', 'M', 'arc', 'rrect', 'M', 'L', 'M', 'L', 'L']);
  assert.equal(pic.iconPath('<path d="M0 0"/>', null), null);
});
