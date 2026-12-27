// s3-fix (W6): s3-rev-orig-1 (room replies use the direct-chat reply surface; DESIGN-3 §15 row 36) and s3-rev-orig-2
// (no extension wording in the model hover text; the browser-only rows are left out of About & diagnostics).
// Live checks (computed styles, titles, rows) are in NOTES.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const R = new URL('../../../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, R), 'utf8');
const CSS = read('Capiz/Web/native/studio.css');
const COMMON = read('Capiz/Web/lib/common.mjs');
const SIDE = read('Capiz/Web/sidepanel.js');

function rule(selector) {
  const at = CSS.indexOf(`${selector} {`);
  assert.ok(at >= 0, `rule ${selector}`);
  return CSS.slice(at, CSS.indexOf('}', at) + 1);
}

test('orig-1: a room reply has the plain reply surface (no speaker tint, coloured border or glow)', () => {
  const block = CSS.slice(CSS.indexOf('s3-fix (s3-rev-orig-1'));
  assert.ok(block.length > 0);
  const card = rule('html.hs-native.hs-direct-chats[data-hermes-mode] .message-row.room-message > .message.assistant');
  assert.match(card, /border-color: var\(--hermes-line/);
  assert.match(card, /background: color-mix\(in srgb, var\(--hermes-card-bg, var\(--hermes-paper\)\) var\(--hermes-bubble-assistant-alpha, 100%\), transparent\);/);
  assert.match(card, /box-shadow: 0 2px 10px rgba\(var\(--hermes-shadow-rgb, 0, 0, 0\), 0\.12\);/);
  assert.doesNotMatch(block, /--bot-tint|linear-gradient|--bot-ink/, 'no speaker tint or speaker-coloured text');
  // the speaker colour appears only as the avatar's 2 px ring
  const uses = block.match(/--bot-bar/g) || [];
  assert.equal(uses.length, 1);
  const avatar = rule('html.hs-native.hs-direct-chats .message-row.room-message > .message.assistant > .message-role .room-avatar.hs-reply-avatar');
  assert.match(avatar, /width: 24px;/);
  assert.match(avatar, /border-radius: 50%;/);
  assert.match(avatar, /box-shadow: 0 0 0 2px var\(--bot-bar/);
  assert.match(avatar, /position: absolute;/);
  const name = rule('html.hs-native.hs-direct-chats .message-row.room-message .message-role');
  assert.match(name, /color: var\(--hs-text, var\(--hermes-ink\)\);/);
  assert.match(name, /opacity: 1;/);
});


test('orig-2: the model hover text speaks for Capiz; the browser build keeps its sentence', () => {
  const fn = COMMON.slice(COMMON.indexOf('export function modelRuntimeStatus('), COMMON.indexOf('// Capiz: readable names for raw provider ids'));
  assert.match(fn, /IS_CAPIZ\n\s+\? 'Capiz asks Hermes to use this model for this chat\.'/);
  assert.match(fn, /IS_CAPIZ\n\s+\? 'Seen in earlier chats\. Older Hermes versions may ignore a per-chat model\.'/);
  const studio = [...fn.matchAll(/IS_CAPIZ\n\s+\? '([^']+)'/g)].map((m) => m[1]);
  assert.equal(studio.length, 2);
  for (const text of studio) assert.doesNotMatch(text, /extension/i);
});

test('orig-2: About & diagnostics leaves out the five browser-only rows in Capiz', () => {
  assert.match(SIDE, /const STUDIO_HIDDEN_CAPABILITY_ROWS = new Set\(\['browserPairing', 'browserContextProvider', 'browserContextUpload', 'browserContextStatus', 'browserCompanionPlugin'\]\);/);
  const fn = SIDE.slice(SIDE.indexOf('function renderCompatibilityPanel() {'), SIDE.indexOf('function renderBrowserLimitsPanel()'));
  assert.match(fn, /\.filter\(\(row\) => !\(IS_CAPIZ && STUDIO_HIDDEN_CAPABILITY_ROWS\.has\(row\?\.key\)\)\);/);
  assert.ok(fn.indexOf('.filter(') < fn.indexOf('capabilitySummaryText(rows'), 'the summary counts the rows shown');
});
