// sec-fix3 (rck2-2): page script can no longer learn whether a path exists. Source checks (the in-app proof is in
// tests/security/sec-fix3/NOTES.md): security.status carries no SecurityLog counters or events; the Settings card
// shows none; the list opens in a native sheet after a click; every openPath/reveal refusal (missing included) is noted
// once and answered after the same delay; dev builds record opens instead of launching apps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const APP = decodeURIComponent(new URL('../../../../Capiz', import.meta.url).pathname);
const bridge = readFileSync(`${APP}/Sources/App/NativeBridge.swift`, 'utf8');
const policy = readFileSync(`${APP}/Sources/App/SecurityPolicy.swift`, 'utf8');
const panel = readFileSync(`${APP}/Web/native/gateway-panel.mjs`, 'utf8');
const between = (text, start, end) => { const a = text.indexOf(start); assert.ok(a >= 0, start); const b = text.indexOf(end, a + start.length); return text.slice(a, b < 0 ? undefined : b); };

test('security.status gives page script no counters or events', () => {
  const op = between(bridge, 'case "security.status":', 'case "security.showLog":');
  assert.ok(!/SecurityLog\.snapshot\(\)/.test(op) && !/counters|recent|total/.test(op.replace(/\/\/.*$/gm, '')), op);
  assert.ok(!/SecurityLog\.snapshot\(\)/.test(bridge), 'no snapshot anywhere in the bridge');
});

test('security.showLog: only after a click, drawn natively, nothing returned', () => {
  const op = between(bridge, 'case "security.showLog":', 'case "voice.webrtc.set":');
  assert.match(op, /guard UserIntent\.recent\(10\) else \{ reply\(false/);
  assert.match(op, /SecurityLogSheet\.show\(window:/);
  assert.match(op, /reply\(true, nil\)/);
  assert.match(policy, /enum SecurityLogSheet/);
  assert.match(between(policy, 'static func show(window: NSWindow?)', '\n    }\n}'), /DevHarness\.recordConfirm\(kind: "security-log"/);
});

test('the Settings card shows no counts or events and asks for the native sheet', () => {
  assert.ok(!/status\.(total|recent|counters)/.test(panel));
  assert.ok(!/Blocked this session|'Latest'/.test(panel));
  assert.match(panel, /nativeCall\('security\.showLog'\)/);
  assert.match(panel, /Show blocked attempts…/);
});

test('every openPath/reveal refusal is noted once and answered after the same delay', () => {
  const open = between(bridge, 'private func openPath(', 'static let genericOpenFailure');
  const reveal = between(bridge, 'case "shell.reveal":', 'case "clipboard.writeText":');
  for (const [name, body] of [['openPath', open], ['reveal', reveal]]) {
    assert.ok(!/reply\(false, Self\.genericOpenFailure\)/.test(body), `${name}: no immediate generic refusal`);
    assert.ok(!/reply\(false, "Read-only live test/.test(body), `${name}: guard refusals delayed too`);
    const refusals = (body.match(/Self\.refuseOpen\(/g) || []).length;
    const notes = (body.match(/SecurityLog\.note\("open"/g) || []).length;
    assert.ok(refusals >= 2, `${name}: ${refusals} delayed refusals`);
    // each disk-dependent refusal and the missing case are noted (the guard counts its own refusals)
    assert.ok(notes >= refusals - 1, `${name}: ${notes} notes for ${refusals} refusals`);
  }
  assert.match(open, /exists \? "refused an item that is not a plain file or folder of this user" : "refused a missing item"/);
  assert.match(reveal, /exists \? "refused to reveal an item that is not a plain file or folder of this user" : "refused to reveal a missing item"/);
  assert.match(bridge, /static let openRefusalDelay: TimeInterval = 0\.15/);
  assert.match(bridge, /DispatchQueue\.main\.asyncAfter\(deadline: startedAt \+ openRefusalDelay\) \{ reply\(false, message\) \}/);
});

test('dev builds record opens and reveals instead of launching another app or Finder', () => {
  const open = between(bridge, 'private func openPath(', 'static let genericOpenFailure');
  assert.ok(open.indexOf('DevHarness.recordOpen(path: url.path, op: "shell.openPath")') < open.indexOf('NSWorkspace.shared.open(url)'));
  const reveal = between(bridge, 'case "shell.reveal":', 'case "clipboard.writeText":');
  assert.ok(reveal.indexOf('DevHarness.recordOpen(path: url.path, op: "shell.reveal")') < reveal.indexOf('activateFileViewerSelecting'));
});
