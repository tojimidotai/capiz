// F2 s3-model: studio/team/identity.mjs (resolvePicture precedence, hostile ui_meta, hues, marks, asset cache,
// monogram SVG, face). Run: node --test <dir>
import test from 'node:test';
import assert from 'node:assert/strict';
import * as id from '../../../../Capiz/Web/studio/team/identity.mjs';
import { HUE_IDS, MARK_IDS } from '../../../../Capiz/Web/lib/team-model.mjs';

const PNG_URL = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 73, 72, 68, 82]).toString('base64')}`;
const cacheWith = (entries) => new Map(Object.entries(entries));
const studio = (picture) => ({ 'hermes-studio': { v: 1, picture } });

test('hues and marks follow the frozen contract (12 hues, 16 marks, ids, mark colours)', () => {
  assert.deepEqual(id.HUES.map((h) => h.id), [...HUE_IDS]);
  assert.equal(id.HUES.length, 12);
  assert.deepEqual(id.MARKS.map((m) => m.id), [...MARK_IDS]);
  assert.equal(id.MARKS.length, 16);
  assert.deepEqual(id.HUES.filter((h) => h.mark !== '#FFFFFF').map((h) => h.id), ['lime', 'amber']);
  for (const h of id.HUES) for (const key of ['top', 'bottom', 'rim', 'mark']) assert.match(h[key], /^#[0-9A-F]{6}$/);
  assert.equal(id.hueById('teal').top, '#14897B');
  assert.equal(id.markById('leaf').icon, 'mark:leaf');
});

test('automatic hue = HUES[FNV-1a(agentId) mod 12] (the kit.monogram hash)', () => {
  assert.equal(id.stableHash(''), 2166136261);
  assert.equal(id.stableHash('a'), 0xE40C292C);
  assert.equal(id.autoHue('bumble'), id.HUES[id.stableHash('bumble') % 12]);
  const seen = new Set(['bumble', 'desk', 'juniper', 'atlas', 'lumen', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n'].map((n) => id.autoHue(n).id));
  assert.ok(seen.size >= 6, 'ids spread across hues');
});

test('precedence 1: has_avatar + cached asset → image; Capiz monogram recipe with matching bytes → monogram', () => {
  const row = { name: 'bumble', has_avatar: true };
  const cache = cacheWith({ bumble: { found: true, src: PNG_URL, size: 4000 } });
  assert.deepEqual(id.resolvePicture(row, cache), { kind: 'image', src: PNG_URL });
  const mono = { ...row, ui_meta: studio({ kind: 'monogram', hue: 'teal', mark: 'leaf', bytes: 4000 }) };
  const record = id.resolvePicture(mono, cache);
  assert.equal(record.kind, 'monogram');
  assert.equal(record.hue, 'teal');
  assert.equal(record.mark, 'leaf');
  assert.equal(record.src, PNG_URL);
  const changedElsewhere = { ...row, ui_meta: studio({ kind: 'monogram', hue: 'teal', bytes: 1234 }) };
  assert.equal(id.resolvePicture(changedElsewhere, cache).kind, 'image', 'bytes differ: another app changed the picture');
  const loading = id.resolvePicture(mono, new Map());
  assert.equal(loading.kind, 'monogram');
  assert.equal(loading.pendingAsset, true, 'recipe drawn while the asset loads');
});

test('precedence 1 while loading, 2 legacy shape, 3 face, 4 fallback; a pet is never fetched', () => {
  const pending = id.resolvePicture({ name: 'bumble', has_avatar: true }, new Map());
  assert.equal(pending.kind, 'face');
  assert.equal(pending.pendingAsset, true);
  const notFound = id.resolvePicture({ name: 'bumble', has_avatar: true }, cacheWith({ bumble: { found: false } }));
  assert.equal(notFound.kind, 'face');
  assert.equal(notFound.pendingAsset, undefined);
  const shape = { name: 'bumble', ui_meta: { 'hermes-bots': { imageKind: 'shape', shape: 'cloud', color: 'hsl(120 68% 58%)' } } };
  assert.deepEqual(id.resolvePicture(shape), { kind: 'legacy-shape', shape: 'cloud', color: 'hsl(120 68% 58%)' });
  const face = id.resolvePicture({ name: 'bumble', ui_meta: { 'hermes-bots': { title: 'Bumble' } } });
  assert.equal(face.kind, 'face');
  assert.equal(face.faceSeed, 'Bumble', 'seed = shown name');
  assert.match(face.src, /^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
  assert.match(face.tint, /^#[0-9a-f]{6}$/i);
  assert.equal(id.resolvePicture({ name: 'desk', display_name: 'Desk' }).faceSeed, 'Desk', 'else display_name');
  assert.equal(id.resolvePicture({ name: 'desk' }).faceSeed, 'desk', 'else the id');
  const broken = id.resolvePicture({ name: 'desk' }, null, { faceGenerator: () => { throw new Error('boom'); } });
  assert.deepEqual(broken, { kind: 'fallback', hue: id.autoHue('desk').id, initials: 'De' });
  const evil = id.resolvePicture({ name: 'desk' }, null, { faceGenerator: () => '<svg><script>alert(1)</script></svg>' });
  assert.equal(evil.kind, 'fallback', 'a generator echoing script is not used');
  const pet = id.resolvePicture({ name: 'desk', ui_meta: { 'hermes-bots': { pet: 'cat', imageKind: 'photo' } } });
  assert.equal(pet.kind, 'face');
  assert.equal(pet.pet, true);
});

test('hostile ui_meta: huge strings, bidi, tag characters, prototype keys, wrong types', () => {
  const recipe = id.parseStudioRecipe({ 'hermes-studio': { v: 1, picture: { kind: 'monogram', hue: 'TEAL', mark: 'skull', initials: '\u202EB\u200Bu\u{E0041}mble', bytes: 1.5, extra: 'x' } } });
  assert.deepEqual(recipe, { kind: 'monogram', initials: 'Bu' });
  assert.equal(id.parseStudioRecipe({ 'hermes-studio': { v: 2, picture: { kind: 'monogram' } } }), null, 'unknown version ignored');
  assert.equal(id.parseStudioRecipe({ 'hermes-studio': { v: 1, picture: { kind: 'video' } } }), null);
  assert.equal(id.parseStudioRecipe({ 'hermes-studio': 'x' }), null);
  assert.equal(id.parseStudioRecipe(JSON.parse('{"__proto__":{"hermes-studio":{"v":1,"picture":{"kind":"monogram"}}}}')), null);
  assert.equal(id.parseStudioRecipe({ 'hermes-studio': { v: 1, picture: { kind: 'picture', bytes: 3_000_000 } } }).bytes, undefined);
  assert.equal(id.parseStudioRecipe({ 'hermes-studio': { v: 1, picture: { kind: 'picture', bytes: '4000' } } }).bytes, undefined);
  assert.equal(id.cleanInitials('x'.repeat(100_000)), 'xx');
  assert.equal(id.cleanInitials('\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'), '\u{1F468}\u{1F469}', 'ZWJ removed; 2 graphemes');
  assert.equal(id.cleanInitials(['B']), '');
  const shapes = [['cloud', 'red'], ['cloud', 'url(javascript:alert(1))'], ['cloud', '#12345'], ['<script>', '#fff'], ['cloud', 'hsl(1 2% 3%)"/><script>'], ['cloud', 'x'.repeat(70)]];
  assert.deepEqual(shapes.map(([shape, color]) => id.parseLegacyShape({ imageKind: 'shape', shape, color })), [null, null, null, null, null, null]);
  assert.deepEqual(id.parseLegacyShape({ imageKind: 'shape', shape: 'drop', color: '#AABBCC' }), { shape: 'drop', color: '#AABBCC' });
  assert.equal(id.parseLegacyShape({ imageKind: 'photo', shape: 'drop', color: '#AABBCC' }), null);
  const name = id.readIdentity({ name: 'b', ui_meta: { 'hermes-bots': { title: 'x'.repeat(50_000) } }, ui_meta_revisions: { 'hermes-bots': 3, 'hermes-studio': -1 } });
  assert.equal(name.title.length, 64);
  assert.deepEqual(name.revisions, { 'hermes-bots': 3, 'hermes-studio': 0 });
});

test('initials: words, camel case, one word, graphemes', () => {
  assert.equal(id.initialsFor('Weather brief'), 'WB');
  assert.equal(id.initialsFor('csv-tools'), 'CT');
  assert.equal(id.initialsFor('bumble'), 'Bu');
  assert.equal(id.initialsFor('myAgent'), 'MA');
  assert.equal(id.initialsFor('Élodie Ünal'), 'ÉÜ');
  assert.equal(id.initialsFor(''), '?');
  assert.equal(id.initialsFor('\u202E\u200B'), '?');
});

test('image sources: only checked raster data URLs, our SVG data URLs, or blob: URLs', () => {
  assert.equal(id.isSafeImageSrc(PNG_URL), true);
  assert.equal(id.isSafeImageSrc('data:image/png;base64,PHN2Zz4='), false, 'bytes are SVG, not PNG');
  assert.equal(id.isSafeImageSrc('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(id.isSafeImageSrc('https://example.com/a.png'), false);
  assert.equal(id.isSafeImageSrc('javascript:alert(1)'), false);
  assert.equal(id.isSafeImageSrc('blob:hermes-studio://app/0b6f3a1e-2c4d-4e5f-8a9b-0c1d2e3f4a5b'), true);
  assert.equal(id.isSafeImageSrc('blob:https://evil.example/0b6f3a1e-2c4d-4e5f-8a9b-0c1d2e3f4a5b'), false);
  assert.equal(id.isSafeImageSrc(id.monogramDataUrl({ hue: 'teal', initials: 'Bu' })), true);
  assert.equal(id.parseRasterDataUrl(`data:image/png;base64,${'A'.repeat(3_000_000)}`), null, 'size cap');
});

test('asset cache: freshness window, dedupe, at most 4 parallel reads, refuses non-raster data', async () => {
  let active = 0;
  let peak = 0;
  let calls = 0;
  let clock = 0;
  const fetchAsset = async (name) => {
    calls += 1; active += 1; peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    if (name === 'svg') return { found: true, data: 'data:image/png;base64,PHN2Zz4=', size: 5 };
    return { found: name !== 'none', data: PNG_URL, size: 16 };
  };
  const cache = id.createAssetCache({ fetchAsset, now: () => clock, ttlMs: 60_000 });
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'a', 'a'];
  const results = await Promise.all(names.map((n) => cache.load(n)));
  assert.equal(peak, 4);
  assert.equal(calls, 7, 'duplicate loads share one read');
  assert.equal(results[0].src, PNG_URL);
  await cache.load('a');
  assert.equal(calls, 7, 'fresh entry reused');
  clock = 61_000;
  assert.equal(cache.isFresh('a'), false);
  await cache.load('a');
  assert.equal(calls, 8, 'stale entry re-read');
  const svg = await cache.load('svg');
  assert.equal(svg.found, false);
  assert.equal(svg.src, undefined);
  assert.equal(cache.stats().refused, 1);
  assert.equal((await cache.load('none')).found, false);
  assert.equal(id.resolvePicture({ name: 'a', has_avatar: true }, cache).kind, 'image');
});

test('monogram SVG: hue colours, escaped initials, first initial under 32 px, mark falls back to initials until registered', () => {
  const svg = id.monogramSvg({ hue: 'teal', initials: 'Bu', size: 96 });
  assert.match(svg, /stop-color="#14897B"/);
  assert.match(svg, />Bu<\/text>/);
  assert.match(id.monogramSvg({ hue: 'teal', initials: 'Bu', size: 24 }), />B<\/text>/);
  const hostile = id.monogramSvg({ hue: 'nope', initials: '<s', size: 64 });
  assert.ok(!hostile.includes('<s<'), 'initials escaped');
  assert.match(hostile, /&lt;s/);
  assert.match(hostile, /stop-color="#876AF3"/, 'unknown hue → first hue');
  assert.match(id.monogramSvg({ hue: 'lime', initials: 'L' }), /fill="#1C1830"/, 'ink mark on lime');
  const withMark = id.monogramSvg({ hue: 'teal', mark: 'leaf', initials: 'Bu' });
  assert.ok(withMark.includes('<text') || withMark.includes('<g transform'), 'mark or initials');
  assert.equal(id.pictureSrc({ kind: 'legacy-shape', shape: 'drop', color: '#AABBCC' }).startsWith('data:image/svg+xml'), true);
  assert.equal(id.pictureSrc({ kind: 'image', src: 'https://x/y.png' }).startsWith('data:image/svg+xml'), true, 'unsafe src replaced by a monogram');
  assert.deepEqual(id.describePicture({ kind: 'monogram', hue: 'teal', mark: 'leaf' }), { code: 'monogram', hue: 'Teal', mark: 'Leaf', initials: '' });
});
