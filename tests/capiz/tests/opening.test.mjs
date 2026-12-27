// The startup opening is native (Capiz/Sources/App/OpeningOverlay.swift). The page's whole part in it: it says once,
// with `startup.ready`, that what is behind the picture may be seen, and it waits for nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const APP = new URL('../../../Capiz/', import.meta.url);
const read = (path) => readFileSync(new URL(path, APP), 'utf8');
const sidepanel = read('Web/sidepanel.js');
const part = (from, to) => {
  const start = sidepanel.indexOf(from);
  assert.ok(start >= 0, `${from} is there`);
  return sidepanel.slice(start, sidepanel.indexOf(to, start));
};

/** startupMayBeSeen and sayStartupReady, as they stand in sidepanel.js, with a page around them. */
function page({ capiz = true, loaded = true, onboarding = null } = {}) {
  const calls = [];
  const frames = [];
  const timers = [];
  const source = part('function startupMayBeSeen(view)', 'function renderStartupReadiness()');
  const made = new Function('IS_CAPIZ', 'onboardingStateLoaded', 'onboardingFlow', 'nativeCall', 'requestAnimationFrame', 'setTimeout',
    `${source}; return { startupMayBeSeen, sayStartupReady };`)(capiz, loaded, onboarding,
    (...args) => { calls.push(args); return Promise.reject(new Error('no native')); }, (fn) => frames.push(fn), (fn, ms) => timers.push({ fn, ms }));
  return { ...made, calls, frames, timers };
}
const checking = { visible: true, phase: 'boot' };

test('ready means: the startup screen is gone, first-run setup is open, or startup stopped on a check', () => {
  const { startupMayBeSeen } = page();
  assert.equal(startupMayBeSeen(checking), false);
  assert.equal(startupMayBeSeen({ visible: false, phase: 'ready' }), true);
  assert.equal(startupMayBeSeen({ visible: true, phase: 'setup-needed' }), true);
  assert.equal(startupMayBeSeen({ visible: true, phase: 'error' }), true);
  assert.equal(page({ onboarding: { isOpen: true } }).startupMayBeSeen(checking), true);
  assert.equal(page({ onboarding: { isOpen: false } }).startupMayBeSeen(checking), false);
});

test('not before it is known whether first-run setup comes', () => {
  assert.equal(page({ loaded: false }).startupMayBeSeen({ visible: false, phase: 'ready' }), false);
  assert.equal(page({ loaded: false }).startupMayBeSeen({ visible: true, phase: 'error' }), false);
});

test('it is said once, without arguments, after the next paint', () => {
  const ui = page();
  ui.sayStartupReady();
  ui.sayStartupReady();
  assert.equal(ui.calls.length, 0);
  assert.equal(ui.frames.length, 1);
  ui.frames[0]();
  assert.equal(ui.calls.length, 0, 'not inside the frame that paints it');
  ui.timers.forEach(({ fn }) => fn());
  assert.deepEqual(ui.calls, [['startup.ready']]);
});

test('a page that is not painted says it too, and a page outside the app says nothing', () => {
  const covered = page();
  covered.sayStartupReady();
  assert.equal(covered.timers.length, 1);
  assert.ok(covered.timers[0].ms <= 300);
  covered.timers[0].fn();
  assert.deepEqual(covered.calls, [['startup.ready']]);
  const browser = page({ capiz: false });
  browser.sayStartupReady();
  assert.equal(browser.frames.length + browser.timers.length + browser.calls.length, 0);
});

test('every paint of the startup screen and the start of first-run setup say it; nothing waits for the opening', () => {
  const render = part('function renderStartupReadiness()', 'function setStartupReadiness(');
  assert.match(render, /if \(startupMayBeSeen\(view\)\) sayStartupReady\(\);\n\}/);
  const setup = part('function maybeOpenOnboarding()', '\n}\n');
  assert.ok(setup.indexOf('sayStartupReady();') > setup.indexOf('openOnboarding({ welcome: true });'));
  assert.match(setup, /if \(!startupReadinessSettled\(\)\) return;/);
  assert.equal(existsSync(new URL('Web/lib/startup-opening.mjs', APP)), false);
  for (const file of ['Web/sidepanel.js', 'Web/native/preload.js', 'Web/native/studio.css', 'Web/sidepanel-themes.css', 'Web/native/boot.mjs']) {
    assert.doesNotMatch(read(file), /hs-?opening|startup-?opening\.mjs|openingHolds/i, file);
  }
});

test('the native op takes nothing from the page, and only the first page of a launch gets an opening', () => {
  const bridge = read('Sources/App/NativeBridge.swift');
  const op = bridge.slice(bridge.indexOf('case "startup.ready":'), bridge.indexOf('case "window.setSidebarVisible":'));
  const code = op.split('\n').filter((line) => !line.trim().startsWith('//')).map((line) => line.trim()).filter(Boolean);
  assert.deepEqual(code, ['case "startup.ready":', 'windowController?.opening?.pageIsReady()', 'reply(true, nil)']);
  const app = read('Sources/App/AppDelegate.swift');
  assert.equal(app.split('playOpening(').length - 1, 1);
  const launch = app.slice(app.indexOf('func applicationDidFinishLaunching'), app.indexOf('private func openingLoader'));
  assert.ok(launch.includes('mainWindow.playOpening('));
  assert.ok(launch.indexOf('mainWindow.playOpening(') < launch.indexOf('mainWindow.showWindow(nil)'));
});
