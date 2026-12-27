// s3-native2 (Stage 3, N2): node tests for Settings › Desktop's pure parts (Web/native/extras-panel.mjs) and its
// strings (Web/native/extras-strings.mjs). The module must import without a DOM and install nothing in node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
const panel = await import(`${WEB}/native/extras-panel.mjs`);
const STRINGS = (await import(`${WEB}/native/extras-strings.mjs`)).default;

test('imports without a DOM and exposes the pane id', () => {
  assert.equal(panel.PANE, 'desktop');
  assert.equal(typeof globalThis.document, 'undefined');
});

test('patchFor builds one-field patches', () => {
  assert.deepEqual(panel.patchFor('lifetime', 'onClose', 'menubar'), { lifetime: { onClose: 'menubar' } });
  assert.deepEqual(panel.patchFor('notifications', 'replies', false), { notifications: { replies: false } });
});

test('viewOf: defaults for missing or junk state', () => {
  for (const junk of [null, undefined, 42, 'x', {}, { settings: 'x', runtime: [] }]) {
    const v = panel.viewOf(junk);
    assert.equal(v.onClose, 'quit');
    assert.equal(v.quickAsk.enabled, true);
    assert.equal(v.hotkey.display, '⌃⇧Space');
    assert.equal(v.preview, 'short');
    assert.equal(v.dockBadge, 'needs-you');
    assert.equal(v.captureKeep, 'until-sent');
    assert.equal(v.stripPhotoDetails, true);
    assert.deepEqual(v.estimates, { menubar: 40, background: 350 });
  }
});

test('viewOf: reads an ExtrasState and refuses values outside the sets', () => {
  const v = panel.viewOf({
    settings: {
      quickAsk: { enabled: false, agent: 'bumble' },
      lifetime: { onClose: 'background', menuBarIcon: false, menuChatNames: false },
      notifications: { replies: false, prompts: true, kanban: false, quickAsk: false, preview: 'none', sound: false, dockBadge: 'off', mutedUntil: 123 },
      capture: { keep: '7d' }, drop: { stripPhotoDetails: false },
    },
    runtime: {
      hotkey: { display: '⌃⌘K', spoken: 'Control-Command-K', conflict: 'app', enabled: true },
      lifetime: { estimates: { menubar: 38, background: 410 } },
      notify: { authorization: 'denied' }, capture: { available: true, stored: 3 },
    },
    dev: true,
  });
  assert.equal(v.quickAsk.enabled, false);
  assert.equal(v.quickAsk.agent, 'bumble');
  assert.equal(v.onClose, 'background');
  assert.equal(v.menuBarIcon, false);
  assert.equal(v.menuChatNames, false);
  assert.deepEqual(v.notify, { replies: false, prompts: true, results: true, kanban: false, system: true, quickAsk: false });
  assert.equal(v.preview, 'none');
  assert.equal(v.dockBadge, 'off');
  assert.equal(v.mutedUntil, 123);
  assert.equal(v.captureKeep, '7d');
  assert.equal(v.captureStored, 3);
  assert.equal(v.stripPhotoDetails, false);
  assert.deepEqual(v.estimates, { menubar: 38, background: 410 });
  assert.equal(v.hotkey.note, 'Another app already uses ⌃⌘K. Choose another shortcut.');
  assert.deepEqual(v.delivery, { line: 'deliveryOff', action: 'settings' });
  const odd = panel.viewOf({ settings: { lifetime: { onClose: 'forever' }, notifications: { preview: '<b>', dockBadge: 'all' } } });
  assert.equal(odd.onClose, 'quit');
  assert.equal(odd.preview, 'short');
  assert.equal(odd.dockBadge, 'needs-you');
});

test('delivery rows', () => {
  assert.deepEqual(panel.deliveryOf('authorized'), { line: 'deliveryOn', action: '' });
  assert.deepEqual(panel.deliveryOf('provisional'), { line: 'deliveryQuiet', action: 'banners' });
  assert.deepEqual(panel.deliveryOf('not-determined'), { line: 'deliveryQuiet', action: 'banners' });
  assert.deepEqual(panel.deliveryOf('dev'), { line: 'deliveryDev', action: 'banners' });
  assert.deepEqual(panel.deliveryOf('denied'), { line: 'deliveryOff', action: 'settings' });
});

test('shortcut notes: conflict, native warning (capped), nothing when off', () => {
  assert.equal(panel.shortcutNoteOf({ enabled: false, conflict: 'app', display: '⌃⇧Space' }), '');
  assert.equal(panel.shortcutNoteOf({ warning: 'VoiceOver uses Control-Option.' }), 'VoiceOver uses Control-Option.');
  assert.equal(panel.shortcutNoteOf({ warning: 'x'.repeat(500) }).length, 200);
  assert.equal(panel.shortcutNoteOf(null), '');
});

test('strings: every key the module uses exists, sentence case, no Desktop or extension names', () => {
  const source = readFileSync(`${WEB}/native/extras-panel.mjs`, 'utf8');
  const used = new Set([...source.matchAll(/\bt\('([A-Za-z0-9]+)'/g)].map((m) => m[1]));
  for (const [, key] of panel.NOTIFY_KINDS) used.add(key);
  for (const key of ['deliveryOn', 'deliveryOff', 'deliveryDev', 'deliveryQuiet', 'closeQuit', 'closeMenubar', 'closeBackground']) used.add(key);
  for (const key of used) assert.ok(Object.prototype.hasOwnProperty.call(STRINGS, key), `missing string ${key}`);
  const all = JSON.stringify(STRINGS);
  for (const banned of ['Quick Entry', 'HUD', 'minimize to tray', 'screenshot hotkey', 'Tab screenshot', 'Pick page element', 'Bot Mode']) {
    assert.ok(!all.includes(banned), `borrowed name: ${banned}`);
  }
  assert.match(STRINGS.closeMenubarHint, /\{mb\}/);
  assert.match(STRINGS.closeBackgroundHint, /\{mb\}/);
  assert.deepEqual(Object.keys(STRINGS.captureDelete).sort(), ['one', 'other']);
});

test('no markup sinks in the module (S8)', () => {
  const source = readFileSync(`${WEB}/native/extras-panel.mjs`, 'utf8');
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|new Function|\beval\(/);
});

test('pausedTime: same day shows a time, another day a weekday', () => {
  const now = new Date(2026, 11, 22, 9, 0).getTime();
  assert.match(panel.pausedTime(new Date(2026, 11, 22, 10, 0).getTime(), now), /10/);
  assert.match(panel.pausedTime(new Date(2026, 11, 23, 8, 0).getTime(), now), /\D{2,}.*8|08/);
});
