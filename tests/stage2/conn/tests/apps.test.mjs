// P-conn: Apps logic (catalog/list/accounts/policy merge, status, tools, filters, logos).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as apps from '../../../../Capiz/Web/studio/pages/connections/apps.mjs';

const catalog = { connectors: [
  { slug: 'mail', name: 'Mail', description: 'Read mail', category: 'Communication', logo_url: 'https://portal.nousresearch.com/logos/mail.png' },
  { slug: 'calendar', name: 'Calendar', description: 'Events', category: 'Productivity', logo_url: null },
  { slug: 'notes', name: 'Notes', description: 'Pages', category: 'Productivity', logo_url: null },
  { slug: 'code-host', name: 'Code Host', description: 'Repos', category: 'Developer', logo_url: null },
] };
const list = { available: true, connectors: [
  { connector: 'mail', enabled: true, connected: true, connection_status: 'active', status_reason: null, gateway_disabled_tools: ['mail_delete'] },
  { connector: 'calendar', enabled: false, connected: false, connection_status: 'expired', status_reason: 'expired', gateway_disabled_tools: [] },
  { connector: 'notes', enabled: true, connected: false, connection_status: null, status_reason: null, gateway_disabled_tools: [] },
  { connector: 'code-host', enabled: false, connected: false, connection_status: null, status_reason: null, gateway_disabled_tools: [] },
  { connector: 'legacy-app', enabled: true, connected: true, connection_status: 'active', status_reason: null, gateway_disabled_tools: [] },
] };
const accounts = { accounts: [
  { connection_id: 'a1', connector: 'mail', status: 'active', alias: 'work', label: 'sam@example.com', disabled: false },
  { connection_id: 'a2', connector: 'mail', status: 'expired', alias: 'home', label: 'fam@example.org', disabled: false },
  { connection_id: 'a3', connector: 'mail', status: 'inactive', alias: null, label: 'old@example.net', disabled: true },
  { connection_id: 'a4', connector: 'calendar', status: 'expired', alias: null, label: 'sam@example.com', disabled: false },
] };
const policy = {
  layers: [
    { kind: 'org', revision: '01JORG0000000000000000000A', body: { mode: 'deny', disabled_connectors: ['code-host'], tools: { mail: ['mail_export'] } } },
    { kind: 'member', revision: '01JMEM0000000000000000000B', body: { mode: 'deny', disabled_connectors: [], tools: { mail: ['mail_delete'] } } },
  ],
  effective: { version: 1, revision: '01JEFF0000000000000000000C', mode: 'deny', disabled_connectors: ['code-host'], tools: { mail: ['mail_export', 'mail_delete'] } },
};

test('merge: sections, accounts best first, retired count, org block, member revision', () => {
  const model = apps.mergeApps({ catalog, list, accounts, policy });
  assert.equal(model.available, true);
  assert.equal(model.memberRevision, '01JMEM0000000000000000000B');
  assert.equal(model.hasMember, true);
  const bySlug = Object.fromEntries(model.apps.map((app) => [app.slug, app]));
  assert.deepEqual(model.apps.map((a) => a.slug), ['mail', 'calendar', 'notes', 'code-host', 'legacy-app']);
  assert.equal(bySlug.mail.section, 'connected');
  assert.deepEqual(bySlug.mail.accounts.map((a) => a.connection_id), ['a1', 'a2']);
  assert.equal(bySlug.mail.retired, 1);
  assert.deepEqual(bySlug.mail.gatewayDisabledTools, ['mail_delete']);
  assert.equal(bySlug.calendar.section, 'connected', 'an expired account still lists the app as connected');
  assert.equal(bySlug.calendar.enabled, false);
  assert.equal(bySlug.notes.section, 'available');
  assert.equal(bySlug['code-host'].orgBlocked, true);
  assert.equal(bySlug.mail.orgBlocked, false);
  assert.equal(bySlug['legacy-app'].name, 'legacy-app', 'an app the catalog dropped is still shown by slug');
  assert.equal(bySlug.mail.logoUrl, 'https://portal.nousresearch.com/logos/mail.png');
});

test('merge: failed reads (null) degrade instead of throwing', () => {
  const model = apps.mergeApps({ catalog, list: null, accounts: null, policy: null });
  assert.equal(model.available, null);
  assert.equal(model.hasMember, false);
  assert.ok(model.apps.every((app) => app.section === 'available' && app.enabled === null && !app.orgBlocked));
  const closed = apps.mergeApps({ catalog, list: { available: false, connectors: [] } });
  assert.equal(closed.available, false);
});

test('status: accounts, attention, sign in again, failed, signing in', () => {
  const s = (accts, connected = false) => apps.appStatus({ accounts: accts, connected });
  assert.deepEqual(s([{ status: 'active' }, { status: 'active' }]), { key: 'accounts', tone: 'ok', count: 2, pulse: false });
  assert.equal(s([{ status: 'active' }, { status: 'expired' }]).key, 'attention');
  assert.equal(s([{ status: 'expired' }]).key, 'signInAgain');
  assert.equal(s([{ status: 'failed' }]).key, 'failed');
  assert.equal(s([{ status: 'pending' }, { status: 'active' }]).key, 'signingIn');
  assert.equal(s([], true).key, 'connected');
  assert.equal(s([]).key, 'notConnected');
});

test('policy helpers: allows by mode, member vs organisation tools, next disabled list', () => {
  assert.equal(apps.policyAllows({ mode: 'unrestricted' }, 'x'), true);
  assert.equal(apps.policyAllows({ mode: 'deny-all' }, 'x'), false);
  assert.equal(apps.policyAllows({ mode: 'allow', connectors: ['x'] }, 'x'), true);
  assert.equal(apps.policyAllows({ mode: 'allow', connectors: ['x'] }, 'y'), false);
  assert.equal(apps.policyAllows({ mode: 'deny', disabled_connectors: ['y'] }, 'y'), false);
  assert.equal(apps.policyAllows(null, 'y'), true);
  assert.deepEqual(apps.memberDisabledTools(policy, 'mail'), ['mail_delete']);
  assert.deepEqual(apps.orgDisabledTools(policy, 'mail'), ['mail_export']);
  assert.deepEqual(apps.memberDisabledTools(policy, 'calendar'), []);
  assert.deepEqual(apps.nextDisabledTools(['a', 'b'], 'a', true), ['b']);
  assert.deepEqual(apps.nextDisabledTools(['a'], 'c', false), ['a', 'c']);
  assert.deepEqual(apps.nextDisabledTools(['a', 'a'], 'a', false), ['a']);
});

test('tool groups: facets in order, on/locked, unknown facet goes to Other', () => {
  const tools = [
    { slug: 'mail_search', name: 'Search', facet: 'read' },
    { slug: 'mail_send', name: 'Send', facet: 'write' },
    { slug: 'mail_delete', name: 'Delete', facet: 'destructive' },
    { slug: 'mail_export', name: 'Export', facet: 'read', deprecated: true },
    { slug: 'mail_ping', name: 'Ping', facet: 'weird', no_auth: true },
  ];
  const groups = apps.toolGroups(tools, { orgDisabled: ['mail_export'], effectiveDisabled: ['mail_delete', 'mail_export'] });
  assert.deepEqual(groups.map((g) => g.facet), ['read', 'write', 'destructive', 'unclassified']);
  const read = groups[0];
  assert.equal(read.total, 2);
  assert.equal(read.on, 1);
  assert.deepEqual(read.tools.find((x) => x.slug === 'mail_export'), { slug: 'mail_export', name: 'Export', description: '', on: false, locked: true, deprecated: true, noAuth: false });
  assert.equal(groups[2].tools[0].on, false);
  assert.equal(groups[2].tools[0].locked, false);
  assert.equal(groups[3].tools[0].noAuth, true);
});

test('filters: every search word, category, distinct categories', () => {
  const model = apps.mergeApps({ catalog, list, accounts, policy });
  assert.deepEqual(apps.filterApps(model.apps, { query: 'mail' }).map((a) => a.slug), ['mail']);
  assert.deepEqual(apps.filterApps(model.apps, { query: 'productivity pages' }).map((a) => a.slug), ['notes']);
  assert.deepEqual(apps.filterApps(model.apps, { category: 'Productivity' }).map((a) => a.slug), ['calendar', 'notes']);
  assert.equal(apps.filterApps(model.apps, { category: 'all' }).length, model.apps.length);
  assert.deepEqual(apps.categories(model.apps), ['Communication', 'Developer', 'Productivity']);
});

test('logos: https through the image proxy, listener paths through REST, anything else monogram', () => {
  const listener = (url) => url.startsWith('http://127.0.0.1:52817/');
  assert.deepEqual(apps.logoSource('https://portal.nousresearch.com/l/mail.png', listener), { src: 'https://portal.nousresearch.com/l/mail.png' });
  assert.deepEqual(apps.logoSource('http://127.0.0.1:52817/mock/connections/logo/mail.png', listener), { path: '/mock/connections/logo/mail.png' });
  assert.deepEqual(apps.logoSource('http://127.0.0.1:52817/x.png?s=2', listener), { path: '/x.png', query: { s: '2' } });
  assert.deepEqual(apps.logoSource('http://example.com/x.png', listener), {});
  assert.deepEqual(apps.logoSource('javascript:alert(1)', listener), {});
  assert.deepEqual(apps.logoSource(null, listener), {});
});

test('aliases follow the connector contract', () => {
  for (const ok of ['work', 'a', 'home-2', 'x'.repeat(32)]) assert.equal(apps.validAlias(ok), true, ok);
  for (const bad of ['', 'Work', '-x', 'x'.repeat(33), 'a b', 'ü']) assert.equal(apps.validAlias(bad), false, bad);
  assert.equal(apps.reasonOf({ reason: 'ALIAS_TAKEN' }), 'ALIAS_TAKEN');
  assert.equal(apps.reasonOf({ detail: { reason: 'POLICY_CONFLICT' } }), 'POLICY_CONFLICT');
});

test('cards come from kit.card directly (the tidyCard workaround went once the kit dropped null children; integ-web)', () => {
  assert.equal(apps.tidyCard, undefined);
});
