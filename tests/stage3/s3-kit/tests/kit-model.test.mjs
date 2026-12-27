// s3-kit: pure parts of the Stage 3 kit (DESIGN-3 §12): palette filter/ranking/sections/keyboard state machine and
// modifiers, meter tones, radio-grid moves, popover placement, menu.popup subtitle passthrough, text cleaning and the
// picture source rule.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const kit = await import(new URL('studio/kit.mjs', WEB).href);
const icons = await import(new URL('studio/icons.mjs', WEB).href);

const SECTIONS = [
  { id: 'agents', title: 'Agents', items: [
    { id: 'desk', title: 'Desk', subtitle: 'Notes and lists' },
    { id: 'bumble', title: 'Bumble', subtitle: 'Household helper', keywords: ['bumble-bot'] },
    { id: 'juniper', title: 'Juniper', subtitle: 'Research lead, bumblebees' },
    { id: 'ana', title: 'Ana Bumatay', subtitle: 'Planner' },
  ] },
  { id: 'rooms', title: 'Rooms', items: [{ id: 'launch', title: 'Launch room', subtitle: 'Bumble, Desk' }] },
  { id: 'more', title: 'More', pinned: true, items: [{ id: 'new-room', title: 'New room…' }] },
];

test('palette filter: title prefix first, then word/keyword prefix, then contains; stable; pinned section stays', () => {
  const out = kit.paletteFilter(SECTIONS, 'bum');
  assert.deepEqual(out.map((s) => s.id), ['agents', 'rooms', 'more']);
  assert.deepEqual(out[0].items.map((i) => i.id), ['bumble', 'ana', 'juniper'], 'Bumble (prefix) · Ana Bumatay (word) · Juniper (subtitle contains)');
  assert.deepEqual(out[1].items.map((i) => i.id), ['launch']);
  assert.deepEqual(out[2].items.map((i) => i.id), ['new-room'], 'pinned section unfiltered');
});

test('palette filter: empty query keeps everything; empty sections hide; nothing-matches ignores pinned sections', () => {
  assert.equal(kit.paletteFilter(SECTIONS, '').reduce((n, s) => n + s.items.length, 0), 6);
  const none = kit.paletteFilter(SECTIONS, 'zzz');
  assert.deepEqual(none.map((s) => s.id), ['more']);
  assert.equal(kit.paletteNothingMatches(none, 'zzz'), true);
  assert.equal(kit.paletteNothingMatches(kit.paletteFilter(SECTIONS, 'desk'), 'desk'), false);
});

test('palette filter folds case and accents and ignores invisible characters in the query and the items', () => {
  const sections = [{ id: 's', title: 'S', items: [{ id: 'e', title: 'Élodie' }, { id: 'x', title: 'Ma\u200Bx' }] }];
  assert.deepEqual(kit.paletteFilter(sections, 'elo')[0].items.map((i) => i.id), ['e']);
  assert.deepEqual(kit.paletteFilter(sections, 'max')[0].items.map((i) => i.id), ['x']);
  assert.deepEqual(kit.paletteFilter(sections, 'M\u202Eax')[0].items.map((i) => i.id), ['x']);
});

test('palette keys: arrows wrap, ⌃N/⌃P, ⌘↑/⌘↓ ends, page keys, Enter with modifiers, Tab completion, Esc, IME', () => {
  const s = { active: 0, count: 4 };
  assert.deepEqual(kit.paletteKey(s, { key: 'ArrowDown' }), { active: 1, handled: true });
  assert.deepEqual(kit.paletteKey({ active: 3, count: 4 }, { key: 'ArrowDown' }), { active: 0, handled: true });
  assert.deepEqual(kit.paletteKey(s, { key: 'ArrowUp' }), { active: 3, handled: true });
  assert.equal(kit.paletteKey(s, { key: 'n', ctrlKey: true }).active, 1);
  assert.equal(kit.paletteKey(s, { key: 'p', ctrlKey: true }).active, 3);
  assert.equal(kit.paletteKey({ active: 1, count: 4 }, { key: 'ArrowDown', metaKey: true }).active, 3);
  assert.equal(kit.paletteKey({ active: 2, count: 4 }, { key: 'ArrowUp', metaKey: true }).active, 0);
  assert.equal(kit.paletteKey({ active: 0, count: 20 }, { key: 'PageDown' }).active, 5);
  assert.equal(kit.paletteKey({ active: 2, count: 20 }, { key: 'PageUp' }).active, 0);
  assert.deepEqual(kit.paletteKey({ active: 2, count: 4 }, { key: 'Enter' }), { active: 2, handled: true, action: 'pick', modifier: null });
  assert.equal(kit.paletteKey(s, { key: 'Enter', metaKey: true }).modifier, 'cmd');
  assert.equal(kit.paletteKey(s, { key: 'Enter', altKey: true }).modifier, 'option');
  assert.equal(kit.paletteKey(s, { key: 'Enter', shiftKey: true }).modifier, 'shift');
  assert.equal(kit.paletteKey(s, { key: 'Tab' }).handled, false, 'Tab is not handled unless the palette completes on Tab');
  assert.deepEqual(kit.paletteKey(s, { key: 'Tab' }, { tabCompletes: true }), { active: 0, handled: true, action: 'pick', modifier: 'tab' });
  assert.equal(kit.paletteKey(s, { key: 'Tab', shiftKey: true }, { tabCompletes: true }).handled, false);
  assert.equal(kit.paletteKey(s, { key: 'Escape' }).action, 'close');
  assert.deepEqual(kit.paletteKey(s, { key: 'Enter', isComposing: true }), { active: 0, handled: false });
  assert.deepEqual(kit.paletteKey(s, { key: 'Process' }), { active: 0, handled: false });
  assert.equal(kit.paletteKey(s, { key: 'a' }).handled, false);
  assert.deepEqual(kit.paletteKey({ active: 0, count: 0 }, { key: 'Enter' }), { active: -1, handled: true }, 'nothing to pick');
  assert.equal(kit.paletteKey({ active: 9, count: 3 }, { key: 'Enter' }).active, 2, 'active is clamped');
});

test('meter tones: defaults 75 % / 90 %, custom absolute thresholds, bad input', () => {
  assert.equal(kit.meterTone(50, 100), 'normal');
  assert.equal(kit.meterTone(75, 100), 'warn');
  assert.equal(kit.meterTone(90, 100), 'danger');
  assert.equal(kit.meterTone(150, 100), 'danger', 'clamped to max');
  assert.equal(kit.meterTone(3, 10, { warn: 2, danger: 8 }), 'warn');
  assert.equal(kit.meterTone(8, 10, { warn: 2, danger: 8 }), 'danger');
  assert.equal(kit.meterTone('x', 100), 'normal');
  assert.equal(kit.meterTone(NaN, 0), 'normal');
  assert.equal(kit.meterTone(-5, 100), 'normal');
});

test('radio grid moves: wrap left/right, rows up/down, shorter last row, Home/End, RTL', () => {
  // 13 items in 7 columns: rows 0-6, 7-12.
  assert.equal(kit.gridMove(0, 'ArrowRight', 13, 7), 1);
  assert.equal(kit.gridMove(12, 'ArrowRight', 13, 7), 0);
  assert.equal(kit.gridMove(0, 'ArrowLeft', 13, 7), 12);
  assert.equal(kit.gridMove(2, 'ArrowDown', 13, 7), 9);
  assert.equal(kit.gridMove(6, 'ArrowDown', 13, 7), 12, 'into the shorter last row: its last item');
  assert.equal(kit.gridMove(9, 'ArrowDown', 13, 7), 9, 'already on the last row');
  assert.equal(kit.gridMove(9, 'ArrowUp', 13, 7), 2);
  assert.equal(kit.gridMove(2, 'ArrowUp', 13, 7), 2);
  assert.equal(kit.gridMove(5, 'Home', 13, 7), 0);
  assert.equal(kit.gridMove(5, 'End', 13, 7), 12);
  assert.equal(kit.gridMove(0, 'ArrowLeft', 13, 7, { rtl: true }), 1);
  assert.equal(kit.gridMove(0, 'x', 13, 7), null);
  assert.equal(kit.gridMove(0, 'ArrowRight', 0, 7), null);
});

test('popover placement: below by default, flips above at the bottom edge, clamps sideways, arrow on the anchor', () => {
  const view = { width: 900, height: 700 };
  const below = kit.placePopover({ left: 100, right: 180, top: 100, bottom: 124 }, { width: 280, height: 160 }, view);
  assert.equal(below.side, 'bottom');
  assert.equal(below.top, 134);
  assert.equal(below.left, 8, 'clamped to the 8 px margin');
  assert.equal(below.arrow, 132, 'arrow under the anchor centre (140 − 8)');
  const flipped = kit.placePopover({ left: 400, right: 480, top: 620, bottom: 644 }, { width: 280, height: 160 }, view);
  assert.equal(flipped.side, 'top');
  assert.equal(flipped.top, 620 - 10 - 160);
  const right = kit.placePopover({ left: 820, right: 880, top: 300, bottom: 324 }, { width: 280, height: 160 }, view, 'right');
  assert.equal(right.side, 'left', 'no room on the right: flips left');
  assert.ok(right.left + 280 <= 900 - 8);
  const arrowClamp = kit.placePopover({ left: 0, right: 10, top: 100, bottom: 120 }, { width: 280, height: 160 }, view);
  assert.equal(arrowClamp.arrow, 14, 'arrow kept 14 px from the corner');
});

test('menu.popup payload: subtitles pass through cleaned and capped; disabled reasons stay in toolTip', () => {
  const payload = kit.menuPayload([
    { id: 'fast', title: 'Fast', subtitle: 'gpt-mini · quick\u202E answers', checked: true },
    { id: 'local', title: 'On this Mac', subtitle: 'llama', enabled: false, disabledReason: 'Local models are off' },
    { id: 'h', title: 'Hermes picks', header: true, subtitle: 'ignored on headers' },
    { separator: true },
    { id: 'long', title: 'Long', subtitle: 'x'.repeat(500) },
    { id: 'plain', title: 'Plain' },
  ], { checks: true });
  assert.deepEqual(payload[0], { id: 'fast', title: 'Fast', enabled: true, checked: true, subtitle: 'gpt-mini · quick answers' });
  assert.equal(payload[1].toolTip, 'Local models are off');
  assert.equal(payload[1].subtitle, 'llama', 'subtitle kept separately from the reason');
  assert.equal(payload[1].title, 'On this Mac — Local models are off');
  assert.equal(payload[2].subtitle, undefined);
  assert.deepEqual(payload[3], { separator: true });
  assert.equal([...payload[4].subtitle].length, kit.MENU_SUBTITLE_MAX);
  assert.equal('subtitle' in payload[5], false);
  const noChecks = kit.menuPayload([{ id: 'a', title: 'A', checked: true }], { checks: false });
  assert.equal(noChecks[0].title, '✓ A');
});

test('cleanText: invisibles and controls removed, whitespace folded, capped by grapheme, non-strings refused', () => {
  assert.equal(kit.cleanText('Bu\u202Emble\u2066 \u200B\n\tbot\u0007'), 'Bumble bot');
  assert.equal(kit.cleanText({ toString: () => '<b>x</b>' }), '', 'objects are not shown');
  assert.equal(kit.cleanText(null), '');
  const accented = 'e\u0301';
  assert.equal(kit.cleanText(accented.repeat(5), 3), `${accented}${accented}…`, 'a base letter and its combining mark count as one');
  // lib/text-safety strips U+200D too (it is invisible), so a ZWJ emoji sequence shows as its parts: by design.
  assert.equal(kit.cleanText('👨‍👩', 10), '👨👩');
  assert.equal(kit.cleanText('x'.repeat(1_000_000), 10).length, 10);
  assert.equal(kit.cleanText('<img src=x onerror=alert(1)>', 200), '<img src=x onerror=alert(1)>', 'text stays text (set with textContent)');
  assert.equal(kit.cleanText('a\u{E0041}\u{E0042}b'), 'ab', 'tag characters removed');
});

test('picture sources: only data:image/… and blob:', () => {
  for (const ok of ['data:image/png;base64,AAAA', 'data:image/svg+xml;utf8,%3Csvg%3E', 'blob:hermes-studio://app/1234', 'data:image/webp;base64,AA']) assert.equal(kit.isSafeImageSrc(ok), true, ok);
  for (const bad of ['javascript:alert(1)', 'https://example.com/a.png', 'data:text/html,<script>', 'hermes-studio://app/assets/x.png', 'file:///etc/passwd', ' data:image/png;base64,AA', 'data:image/svg+xml', null, 42]) assert.equal(kit.isSafeImageSrc(bad), false, String(bad));
});

test('hues, marks and sizes match DESIGN-3 §3.4/§3.2; the automatic hue is stable', () => {
  assert.equal(kit.AVATAR_HUES.length, 12);
  assert.deepEqual(kit.AVATAR_HUES.map((h) => h.id), ['violet', 'iris', 'azure', 'teal', 'jade', 'lime', 'amber', 'tangerine', 'coral', 'rose', 'orchid', 'graphite']);
  assert.equal(kit.AVATAR_HUES.find((h) => h.id === 'lime').mark, '#1C1830');
  assert.equal(kit.avatarHue('teal').id, 'teal');
  assert.equal(kit.avatarHue('__proto__', 'bumble').id, kit.avatarHue('', 'bumble').id, 'unknown hue → automatic');
  assert.equal(kit.avatarHue('', 'bumble').id, kit.avatarHue(undefined, 'bumble').id);
  assert.deepEqual([...kit.AVATAR_SIZES], [16, 20, 24, 28, 32, 44, 64, 96]);
  assert.equal(icons.MARK_IDS.length, 16);
  for (const id of icons.MARK_IDS) assert.ok(icons.hasIcon(`mark:${id}`), id);
  for (const name of ['room', 'thread', 'capture', 'at', 'slash', 'drop', 'direct', 'steer', 'queue']) assert.ok(icons.hasIcon(name), name);
  for (const name of icons.ICON_NAMES) assert.doesNotMatch(icons.iconInner(name), /<script|on[a-z]+=|javascript:|href/i, name);
});

test('avatar state words are what the accessible name adds', () => {
  assert.equal(kit.avatarStateWords({ state: 'idle' }), '');
  assert.equal(kit.avatarStateWords({ state: 'working' }), 'working');
  assert.equal(kit.avatarStateWords({ state: 'waiting', open: true }), 'needs you, open');
  assert.equal(kit.avatarStateWords({ state: 'unavailable' }), 'not available');
});

test('palette sections are capped (a huge catalog cannot stall typing)', () => {
  const items = Array.from({ length: 5000 }, (_, i) => ({ id: `s${i}`, title: `skill ${i}` }));
  const t0 = Date.now();
  const out = kit.paletteFilter([{ id: 'skills', title: 'Skills', items }], 'skill');
  assert.equal(out[0].items.length, kit.PALETTE_SECTION_MAX);
  assert.ok(Date.now() - t0 < 2000);
});
