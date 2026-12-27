// sec-fix4 (rck3-4, rck3-5, rck3-6): source checks for the native side (the in-app proof is in
// tests/security/sec-fix4/NOTES.md; Swift unit tests in tests/stage2/f0fix/tests/swift/sec4-tests.swift).
//   rck3-4: only Capiz's exact fixed addresses skip the link sheet; the Help menu goes through ExternalOpener; the
//           read-only guard refuses links that name a local address inside them.
//   rck3-5: under the guard, openPath/reveal refusals get the same answers as in a normal launch.
//   rck3-6: openPath/reveal need a click (one per click), decided before the disk is touched; the owner rule holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const APP = decodeURIComponent(new URL('../../../../Capiz', import.meta.url).pathname);
const read = (p) => readFileSync(`${APP}/${p}`, 'utf8');
const rules = read('Sources/App/SecurityRules.swift');
const policy = read('Sources/App/SecurityPolicy.swift');
const bridge = read('Sources/App/NativeBridge.swift');
const guardSrc = read('Sources/App/ReadOnlyGuard.swift');
const delegate = read('Sources/App/AppDelegate.swift');
const between = (text, start, end) => { const a = text.indexOf(start); assert.ok(a >= 0, start); const b = text.indexOf(end, a + start.length); return text.slice(a, b < 0 ? undefined : b); };
const code = (text) => text.replace(/^\s*\/\/.*$/gm, '');

test('rck3-4: first-party = exact fixed addresses, the page link is one of them', () => {
  const list = between(rules, 'static let firstPartyURLs: Set<String> = [', ']');
  const urls = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(urls, ['https://hermes-agent.nousresearch.com/docs',
    'https://hermes-agent.nousresearch.com/docs/user-guide/desktop#use-the-desktop-workspace-from-a-browser']);
  const webapp = read('Web/lib/hermes-webapp.mjs').match(/WEBAPP_DOCS_URL = '([^']+)'/)[1];
  const html = read('Web/sidepanel.html').match(/id="webappDocsLink"[^>]*href="([^"]+)"/)[1];
  assert.equal(webapp, urls[1]);
  assert.equal(html, urls[1]);
  const fn = between(rules, 'static func isFirstPartyLink', 'static func untrustedLinkReason');
  assert.match(fn, /firstPartyURLs\.contains\(url\.absoluteString\)/);
  assert.ok(!/hasPrefix|pathPrefix/.test(code(fn)), 'no prefix matching');
});

test('rck3-4: the Help menu opens through ExternalOpener; the guard refuses embedded local targets', () => {
  assert.match(delegate, /ExternalOpener\.openStudioLink\(url, via: "help"\)/);
  assert.ok(!/NSWorkspace\.shared\.open\(url\)/.test(code(delegate)));
  const studio = between(policy, 'static func openStudioLink', 'private static func resolve');
  assert.match(studio, /guard ExternalOpenPolicy\.isFirstPartyLink\(url\) else/);
  assert.match(studio, /launch\(url, target: SecurityLog\.target\(url\), via: via, asked: false\)/);
  assert.match(between(guardSrc, 'static func evaluateExternalOpen', 'static func checkExternalLookup'),
    /if ExternalOpenPolicy\.embeddedLocalTarget\(url\) != nil \{ return refuse\("embedded"\) \}/);
});

test('a link of a temporary chat leaves no address in the log', () => {
  const opener = code(between(policy, 'enum ExternalOpener {', '\n}'));
  assert.match(opener, /let target = quiet \? "an address" : SecurityLog\.target\(url\)/);
  assert.equal(opener.match(/SecurityLog\.target\(url\)/g).length, 3, 'there, and twice in openStudioLink for the own links of Capiz');
  for (const line of opener.match(/.*(?:SecurityLog\.note|Log\.info)\(.*/g)) assert.doesNotMatch(line.replace('SecurityLog.target(url)', ''), /\\\((?:url|shown|host)\b/, line);
});

test('rck3-6: openPath and reveal take one activation before anything looks at the disk', () => {
  const open = between(bridge, 'private func openPath(', 'static let genericOpenFailure');
  const reveal = between(bridge, 'case "shell.reveal":', 'case "clipboard.writeText":');
  for (const [name, body] of [['openPath', open], ['reveal', reveal]]) {
    const gate = body.indexOf('UserIntent.takeActivation(Self.openActivationWindow)');
    const disk = body.indexOf('FileManager.default.fileExists');
    assert.ok(gate > 0 && disk > gate, `${name}: click gate before the disk`);
    assert.match(body, /Self\.refuseOpen\(Self\.noClickOpenFailure, startedAt: started, reply: reply\)/, `${name}: path-independent answer, same delay`);
  }
  assert.match(bridge, /static let noClickOpenFailure = "Capiz opens and shows files only right after you click\."/);
  assert.match(between(bridge, 'static func safeLocalItem', 'static func isAliasFile'), /guard st\.st_uid == getuid\(\) else \{ return nil \}/);
  // Choosing a native menu item counts as a click (both the real menu and the harness's auto-select).
  assert.equal((bridge.match(/if chosen != nil \{ UserIntent\.markNow\(\) \}/g) || []).length, 2);
  const intent = between(policy, 'enum UserIntent', 'enum ConfirmPrompt');
  // sec-fix5 (rck4-3), tightened: a mouse button released still counts; a key press only when it activates a focused
  // control (Return/Enter/Space, no repeat, no Command/Control/Option, not while typing in a text field).
  assert.match(intent, /case \.leftMouseUp, \.otherMouseUp: UserIntent\.markNow\(\)/);
  assert.doesNotMatch(intent, /case \.leftMouseUp, \.otherMouseUp, \.keyDown: UserIntent\.markNow\(\)/);
  assert.match(intent, /if ActivationRule\.keyActivates\(keyCode: event\.keyCode, isRepeat: event\.isARepeat,/);
  assert.match(intent, /ActivationRule\.take\(now:/);
  assert.match(rules, /enum ActivationRule/);
});

test('rck3-5: under the guard every refusal gets a normal answer (by name, or the generic one)', () => {
  assert.ok(!/"Read-only live test: Capiz/.test(bridge), 'no guard-specific answer text for opens and reveals');
  const open = between(bridge, 'private func openPath(', 'static let genericOpenFailure');
  const byName = open.indexOf('if let byName {');
  const guardAnswer = open.indexOf('if let guardRefusal {');
  assert.ok(byName > 0 && guardAnswer > byName, 'a type refused by name answers by name first');
  assert.match(between(open, 'if let guardRefusal {', 'guard exists'), /Self\.refuseOpen\(Self\.genericOpenFailure, startedAt: started, reply: reply\)/);
  const reveal = between(bridge, 'case "shell.reveal":', 'case "clipboard.writeText":');
  assert.match(between(reveal, 'ReadOnlyGuard.checkLocalOpen(', 'return\n'), /Self\.refuseOpen\(Self\.genericOpenFailure, startedAt: started, reply: reply\)/);
});
