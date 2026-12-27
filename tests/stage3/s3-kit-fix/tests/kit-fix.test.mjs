// s3-kit-fix: M1 (palette key auto-repeat never picks again) as pure paletteKey checks, plus source guards for the
// M1 pick lock and the M2 layering rules. The live behaviour is tested in tests/layers-flow.sh (own dev instance).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const KIT_URL = new URL('../../../../Capiz/Web/studio/kit.mjs', import.meta.url);
const kit = await import(KIT_URL.href);
const src = readFileSync(KIT_URL, 'utf8');

test('M1: a repeated Return is handled but never picks; a fresh Return still picks', () => {
  assert.deepEqual(kit.paletteKey({ active: 1, count: 3 }, { key: 'Enter', repeat: true }), { active: 1, handled: true });
  const fresh = kit.paletteKey({ active: 1, count: 3 }, { key: 'Enter' });
  assert.equal(fresh.action, 'pick');
  assert.equal(kit.paletteKey({ active: 0, count: 2 }, { key: 'Enter', repeat: true, metaKey: true }).action, undefined);
});

test('M1: a repeated Tab never completes; a fresh Tab does; Tab without tabCompletes is unchanged', () => {
  assert.deepEqual(kit.paletteKey({ active: 0, count: 2 }, { key: 'Tab', repeat: true }, { tabCompletes: true }), { active: 0, handled: true });
  assert.equal(kit.paletteKey({ active: 0, count: 2 }, { key: 'Tab' }, { tabCompletes: true }).modifier, 'tab');
  assert.deepEqual(kit.paletteKey({ active: 0, count: 2 }, { key: 'Tab', repeat: true }), { active: 0, handled: false });
});

test('M1: pick() holds a lock while onPick is pending', () => {
  const body = src.slice(src.indexOf('async function pick('), src.indexOf('function handleKey('));
  assert.match(body, /if \(!item \|\| !openState \|\| picking\) return;/);
  assert.match(body, /picking = true;/);
  assert.match(body, /finally \{ picking = false; \}/);
});

test('M2: a sheet closes open overlays first and leaves keys and focus to an overlay above it', () => {
  const sheetSrc = src.slice(src.indexOf('export function sheet('), src.indexOf('export function openSheetCount('));
  assert.ok(sheetSrc.indexOf('closeKitOverlays();') > 0 && sheetSrc.indexOf('closeKitOverlays();') < sheetSrc.indexOf('const previousFocus'));
  assert.match(sheetSrc, /function onKey\(event\) \{\n\s+if \(sheetStack\[sheetStack.length - 1\] !== handle\) return;\n\s+if \(kitOverlayOpen\(\) \|\| inKitOverlay\(event.target\)\) return;/);
  assert.match(sheetSrc, /holdKitFocus\(panel,/);
  assert.doesNotMatch(src, /holdFocusInside\(/);
  assert.match(src, /const KIT_OVERLAY = '\.hs-k-pop, \.hs-k-pal-layer';/);
  const palSrc = src.slice(src.indexOf('export function palette('), src.indexOf('export function popover('));
  assert.match(palSrc, /openPalettes\.add\(handle\)/);
  assert.match(palSrc, /openPalettes\.delete\(handle\)/);
});
