// sec-fix3 (rck2-3): Capiz can't see or stop a redirect the browser follows, so links that came from Hermes or remote
// content ask first with the full address; only Capiz's own fixed links open after a click without a sheet. Source
// checks; the decisions themselves are unit-tested in the guard test runner (sec3-tests.swift) and proven in the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const APP = decodeURIComponent(new URL('../../../../Capiz', import.meta.url).pathname);
const rules = readFileSync(`${APP}/Sources/App/SecurityRules.swift`, 'utf8');
const policy = readFileSync(`${APP}/Sources/App/SecurityPolicy.swift`, 'utf8');

test('after a public-only lookup only first-party links open; everything else asks', () => {
  const fn = rules.slice(rules.indexOf('static func afterLookup(url: URL'), rules.indexOf('static let firstPartyLinks'));
  assert.match(fn, /case \.publicOnly:\s*\n\s*if isFirstPartyLink\(url\) \{ return \.open \}\s*\n\s*return \.confirm\(untrustedLinkReason\(url\)\)/);
  assert.match(policy, /ExternalOpenPolicy\.afterLookup\(url: url, lookup\)/);
  assert.ok(!/afterLookup\(host:/.test(rules + policy));
});

test('the first-party list is Capiz\'s docs only, matched exactly', () => {
  // Updated by sec-fix4 (rck3-4, tightened): whole fixed addresses instead of a host + path prefix.
  const list = rules.match(/static let firstPartyURLs: Set<String> = \[\n([\s\S]*?)\n {4}\]/);
  assert.ok(list);
  assert.deepEqual(list[1].split('\n').map((line) => line.trim()), [
    '"https://hermes-agent.nousresearch.com/docs",',
    '"https://hermes-agent.nousresearch.com/docs/user-guide/desktop#use-the-desktop-workspace-from-a-browser",',
  ]);
  const fn = rules.slice(rules.indexOf('static func isFirstPartyLink'), rules.indexOf('static func untrustedLinkReason'));
  assert.match(fn, /url\.scheme == "https", url\.user == nil, url\.password == nil, url\.port == nil, url\.query == nil/);
  assert.match(fn, /embeddedLocalTarget\(url\) == nil/);
  assert.match(fn, /return firstPartyURLs\.contains\(url\.absoluteString\)/);
});

test('no silent pre-fetch: Capiz never requests the link itself before handing it over', () => {
  const opener = policy.slice(policy.indexOf('enum ExternalOpener'));
  assert.ok(!/URLSession|dataTask|URLRequest/.test(opener), 'ExternalOpener does not fetch the link');
});

