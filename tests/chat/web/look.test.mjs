// What the main page tells the small windows about the theme (chat.look), and when.
import assert from 'node:assert/strict';
import test from 'node:test';
import { installChatLook, lookOf } from '../../../Capiz/Web/studio/pages/local-chat/look.mjs';

const rootOf = (dataset, vars = {}) => {
  const names = Object.keys(vars);
  return { dataset, vars, style: { get length() { return Object.keys(vars).length; }, [Symbol.iterator]: () => Object.keys(vars)[Symbol.iterator](), getPropertyValue: (name) => vars[name] ?? '' }, names };
};
const dark = () => ({ hermesTheme: 'studio', hermesMode: 'dark', hermesEffectiveMode: 'dark' });

test('only the colours and letters of the theme go along', () => {
  const root = rootOf(dark(), { '--hermes-ink': ' #fff ', '--hermes-font-ui': '"Avenir Next", sans-serif', '--hermes-text-zoom': '1.1', '--hermes-bottom-dock-height': '207px',
    '--background-art': 'url("a.svg")', '--hs-sidebar-w': '288px', '--hermes-bad': 'url(https://x.example)', color: 'red' });
  assert.deepEqual(lookOf(root), { theme: 'studio', mode: 'dark', effective: 'dark', vars: { '--hermes-ink': '#fff', '--hermes-font-ui': '"Avenir Next", sans-serif', '--hermes-text-zoom': '1.1' } });
});
test('no theme yet: nothing is said', () => {
  assert.equal(lookOf(rootOf({})), null);
  assert.equal(lookOf(rootOf({ ...dark(), hermesTheme: 'a b' })), null);
  assert.equal(lookOf(rootOf({ hermesTheme: 'studio', hermesMode: 'dark' })).effective, 'dark');
});
test('said at the start and after a change, never twice the same, and again if it was not taken', async () => {
  const said = [], timers = []; let changed; let fail = false;
  class Observer { constructor(told) { changed = told; } observe(_root, what) { this.what = what; assert.ok(what.attributeFilter.includes('data-hermes-theme')); } disconnect() { changed = () => {}; } }
  const root = rootOf(dark());
  const end = installChatLook({ root, Observer, later: (run) => timers.push(run), never: () => {}, call: async (command, body) => { said.push([command, body.theme, body.effective]); if (fail) throw new Error('not_now'); } });
  const next = async () => { for (const run of timers.splice(0)) run(); await new Promise((done) => { setImmediate(done); }); };
  assert.deepEqual(said, [['chat.look', 'studio', 'dark']]);
  changed(); changed(); assert.equal(timers.length, 1, 'many changes are one'); await next();
  assert.equal(said.length, 1, 'nothing new');
  root.dataset.hermesEffectiveMode = 'light'; fail = true; changed(); await next(); assert.equal(said.length, 2);
  fail = false; changed(); await next(); assert.equal(said.length, 3, 'once more, it was not taken');
  changed(); await next(); assert.equal(said.length, 3);
  end(); root.dataset.hermesTheme = 'nous'; changed(); await next(); assert.equal(said.length, 3);
});
