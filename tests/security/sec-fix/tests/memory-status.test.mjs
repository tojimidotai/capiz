// sec-fix (live-A3): Hermes' 'unavailable' is "Software missing" only when the dependencies are missing.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
const { providerStatus } = await import(`${WEB}/studio/pages/memory/settings.mjs`);

test('unavailable with dependencies installed → Not loading (parked or availability check failed)', () => {
  assert.deepEqual(providerStatus('unavailable', { setup: { dependencies_installed: true } }), { tone: 'warn', key: 'statusNotLoading' });
});
test('unavailable with dependencies missing → Software missing', () => {
  assert.deepEqual(providerStatus('unavailable', { setup: { dependencies_installed: false } }), { tone: 'danger', key: 'statusUnavailable' });
});
test('other statuses unchanged', () => {
  assert.equal(providerStatus('ready').key, 'statusReady');
  assert.equal(providerStatus('needs_config').key, 'statusNeedsConfig');
  assert.equal(providerStatus('missing').key, 'statusMissing');
  assert.equal(providerStatus('unavailable').key, 'statusUnavailable', 'without a row: old mapping');
});
