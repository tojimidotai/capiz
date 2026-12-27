// s3-adopt-fix ADS-1: a Market › Installed plugin setting holding half-typed (unparseable) JSON is unsaved work.
// kit.schemaForm.changedValues() skips JSON that doesn't parse, so the form also compares each textarea's text with
// the text it opened with. Run: node --test tests/stage3/s3-adopt-fix/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const market = await import(new URL('studio/pages/market/installed.mjs', WEB).href);
const src = readFileSync(new URL('studio/pages/market/installed.mjs', WEB), 'utf8');

const START = '[\n  "news@example.org"\n]';
const area = (value, isConnected = true) => ({ value, isConnected });

test('ADS-1: half-typed JSON in a connected field is listed even though changedValues() skipped it', () => {
  // What the live form gives for '["news@example.org", "half typed': changedValues() = {}, changedSecrets() = {}.
  assert.equal(market.pluginSettingsDirty({}, {}, [[area('["news@example.org", "half typed'), START]]), true);
  assert.equal(market.pluginSettingsDirty({}, {}, [[area(''), START]]), true, 'a cleared JSON field is typing too');
});

test('ADS-1: unchanged, reverted, disconnected and malformed text lists stay clean', () => {
  assert.equal(market.pluginSettingsDirty({}, {}, [[area(START), START]]), false, 'unchanged');
  const typed = area('["x", "half');
  assert.equal(market.pluginSettingsDirty({}, {}, [[typed, START]]), true);
  typed.value = START;
  assert.equal(market.pluginSettingsDirty({}, {}, [[typed, START]]), false, 'reverted');
  assert.equal(market.pluginSettingsDirty({}, {}, [[area('["x", "half', false), START]]), false, 'a replaced form no longer counts');
  assert.equal(market.pluginSettingsDirty({}, {}, [[{ value: 'x' }, START]]), false, 'isConnected must be true');
  for (const texts of [undefined, null, 'x', {}, [null], [[]], [[null, START]], [['not an element', START]]]) {
    assert.equal(market.pluginSettingsDirty({}, {}, texts), false, JSON.stringify(texts));
  }
});

test('ADS-1: values and secrets still decide as before (the original two-argument cases)', () => {
  assert.equal(market.pluginSettingsDirty({}, {}), false);
  assert.equal(market.pluginSettingsDirty({ depth: 3 }, {}), true);
  assert.equal(market.pluginSettingsDirty({}, { API_KEY: null }), true);
  assert.equal(market.pluginSettingsDirty(null, undefined), false);
  assert.equal(market.pluginSettingsDirty({ depth: 3 }, {}, [[area(START), START]]), true);
});

test('ADS-1 wiring: the form remembers each textarea\'s opening text and settingsDirty passes it; guard first', () => {
  assert.match(src, /insp\.form = form;\n\s*insp\.texts = \[\.\.\.form\.el\.querySelectorAll\('textarea'\)\]\.map\(\(ta\) => \[ta, ta\.value\]\);/);
  assert.match(src, /insp\.form = null;\n\s*insp\.texts = \[\];/, 'a form without fields drops old texts');
  const body = src.slice(src.indexOf('const settingsDirty = () => {'), src.indexOf('function focusSettings()'));
  assert.match(body, /if \(!form \|\| ctx\.api\.readOnly \|\| !insp\.settingsBox\.isConnected\) return false;/, 'never dirty under the read-only guard');
  assert.match(body, /pluginSettingsDirty\(form\.changedValues\(\), form\.changedSecrets\(\), insp\.texts\)/);
});
