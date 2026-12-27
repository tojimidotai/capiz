// P-market: catalog-model.mjs tests (BUILD-PLAN §7 P-market: facets, search (all terms), Recommended sort,
// "Works on this Mac" (platforms, requires_hermes vs 1.0.7)).
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const m = await import(new URL('studio/pages/market/catalog-model.mjs', WEB).href);

function raw(name, extra = {}) {
  return {
    name, title: extra.title ?? name.replace(/-/g, ' '), description: extra.description ?? `About ${name}.`, maintainer: extra.maintainer ?? 'someone',
    tier: extra.tier ?? 'community', category: extra.category ?? 'tools', version: '1.0.0', requires_hermes: extra.requires ?? '',
    platforms: extra.platforms ?? [], image: extra.image ?? '', screenshots: extra.screenshots ?? [], docs_url: extra.docs ?? '',
    repo: `https://github.com/x/${name}`, sha: 'a'.repeat(40), capabilities: { provides_tools: extra.tools ?? [], provides_hooks: extra.hooks ?? [], provides_middleware: [], requires_env: extra.env ?? [] },
    known_issues: [], installed: extra.installed ?? false, installed_sha: null, update_available: extra.update ?? false, runtime_status: null,
  };
}

const PAYLOAD = {
  entries: [
    raw('weather-brief', { title: 'Weather brief', tier: 'official', tools: ['get_forecast'], env: ['WEATHER_KEY'], installed: true }),
    raw('csv-tools', { title: 'CSV tools', tier: 'verified', installed: true, update: true, tools: ['csv_chart'] }),
    raw('voice-studio', { title: 'Voice studio', tier: 'community', category: 'voice', maintainer: 'maraok' }),
    raw('linux-notify', { title: 'Linux notify', category: 'desktop', platforms: ['linux'] }),
    raw('future-lab', { title: 'Future lab', category: 'models', requires: '>=9.0' }),
    raw('mac-clock', { title: 'Menu bar clock', category: 'desktop', platforms: ['macos'] }),
    raw('kitchen-timer', { title: 'Kitchen timer', tier: '', category: 'general' }),
    raw('plant-care', { title: 'Plant care', category: '' }),
    raw('alpha-tool', { title: 'Alpha tool', tier: 'official', category: 'automation', hooks: ['on_turn_end'] }),
  ],
  removed: [{ name: 'coin-miner-helper', repo: 'https://github.com/cpu-hog/coin-miner-helper', reason: 'Mined coins quietly.', date: '2026-10-02' }],
  generated_at: '2026-12-20T00:00:00Z',
};

test('requiresHermes judges specs against 1.0.7', () => {
  assert.deepEqual(m.requiresHermes(''), { ok: true, minimum: '' });
  assert.equal(m.requiresHermes('>=1.0.0').ok, true);
  assert.equal(m.requiresHermes('>=1.0.7').ok, true);
  assert.equal(m.requiresHermes('>=1.0.8').ok, false);
  assert.equal(m.requiresHermes('>=9.0').ok, false);
  assert.equal(m.requiresHermes('>=9.0').minimum, '9.0');
  assert.equal(m.requiresHermes('>1.0.6').ok, true);
  assert.equal(m.requiresHermes('>1.0.7').ok, false);
  assert.equal(m.requiresHermes('<1.0.0').ok, false);
  assert.equal(m.requiresHermes('<=1.0.7').ok, true);
  assert.equal(m.requiresHermes('==1.0.7').ok, true);
  assert.equal(m.requiresHermes('!=1.0.7').ok, false);
  assert.equal(m.requiresHermes('>=1.0, <2').ok, true);
  assert.equal(m.requiresHermes('>=1.0, <1.0.5').ok, false);
  assert.equal(m.requiresHermes('1.1').ok, false, 'a bare version means this or newer');
  assert.equal(m.requiresHermes('1.0').ok, true);
  assert.equal(m.requiresHermes('~=1.0').ok, true);
  assert.equal(m.requiresHermes('~=1.1').ok, false);
  assert.equal(m.requiresHermes('~=0.9').ok, false, '~=0.9 stops before 1.0');
  assert.equal(m.requiresHermes('>= 1.0.5').ok, true, 'spaces after the operator');
  assert.equal(m.requiresHermes('whatever').ok, true, 'unreadable specs are left to Hermes');
  assert.equal(m.requiresHermes('>=1.0.8', '1.0.8').ok, true);
});

test('platformOk and worksHere: empty platforms run anywhere; macOS aliases count', () => {
  assert.equal(m.platformOk([]), true);
  assert.equal(m.platformOk(['darwin', 'linux']), true);
  assert.equal(m.platformOk(['macos']), true);
  assert.equal(m.platformOk(['MacOS']), true);
  assert.equal(m.platformOk(['linux']), false);
  assert.equal(m.platformOk(['windows']), false);
  assert.deepEqual(m.worksHere({ platforms: ['linux'] }), { ok: false, reason: 'platform', minimum: '' });
  assert.deepEqual(m.worksHere({ platforms: [], requires_hermes: '>=9.0' }), { ok: false, reason: 'hermes', minimum: '9.0' });
  assert.equal(m.worksHere({ platforms: ['darwin'], requires_hermes: '>=1.0.5' }).ok, true);
  assert.equal(m.platformLabel('darwin'), 'macOS');
  assert.equal(m.platformLabel('win32'), 'Windows');
});

test('normalizeCatalog shapes entries, keeps https-only links and buckets unknown tiers/categories', () => {
  const catalog = m.normalizeCatalog({
    ...PAYLOAD,
    entries: [...PAYLOAD.entries, raw('', {}), raw('bad-links', { image: 'http://example.com/x.png', docs: 'javascript:alert(1)', screenshots: ['https://ok/x.png', 'ftp://no'] })],
  });
  assert.equal(catalog.total, 10, 'nameless entries are dropped');
  const kitchen = catalog.entries.find((e) => e.name === 'kitchen-timer');
  assert.equal(kitchen.tier, 'community');
  assert.equal(kitchen.rawTier, '');
  const plant = catalog.entries.find((e) => e.name === 'plant-care');
  assert.equal(plant.category, m.UNCATEGORIZED);
  const bad = catalog.entries.find((e) => e.name === 'bad-links');
  assert.equal(bad.image, '');
  assert.equal(bad.docsUrl, '');
  assert.deepEqual(bad.screenshots, ['https://ok/x.png']);
  assert.equal(bad.repoLabel, 'github.com/x/bad-links');
  assert.equal(bad.shaShort, 'aaaaaaa');
  assert.equal(catalog.removed.length, 1);
  assert.equal(catalog.removed[0].removed, true);
  assert.equal(catalog.removed[0].removedReason, 'Mined coins quietly.');
  assert.equal(m.cardStatus(catalog.removed[0]), 'removed');
  assert.equal(m.cardStatus(catalog.entries.find((e) => e.name === 'csv-tools')), 'update');
  assert.equal(m.cardStatus(catalog.entries.find((e) => e.name === 'weather-brief')), 'installed');
  assert.equal(m.cardStatus(catalog.entries.find((e) => e.name === 'voice-studio')), null);
});

test('search: every term must appear in name, title, description, maintainer, category, tier or capabilities', () => {
  const catalog = m.normalizeCatalog(PAYLOAD);
  const names = (query, extra = {}) => m.filterEntries(catalog.entries, { query, worksHere: false, ...extra }).map((e) => e.name);
  assert.deepEqual(names('forecast'), ['weather-brief'], 'tool names are searched');
  assert.deepEqual(names('weather_key'), ['weather-brief'], 'env names are searched');
  assert.deepEqual(names('maraok'), ['voice-studio'], 'maintainer');
  assert.deepEqual(names('on_turn_end'), ['alpha-tool'], 'hooks');
  assert.deepEqual(names('CSV chart'), ['csv-tools'], 'all terms, any order, case-insensitive');
  assert.deepEqual(names('csv voice'), [], 'all terms must match');
  assert.ok(names('verified').includes('csv-tools'), 'tier');
  assert.ok(names('voice').includes('voice-studio'), 'category');
  assert.deepEqual(m.searchTerms('  “Weather”   brief '), ['weather', 'brief']);
});

test('facets: tier, category, installed only, updates only, works on this Mac (default on)', () => {
  const catalog = m.normalizeCatalog(PAYLOAD);
  const names = (filters) => m.filterEntries(catalog.entries, filters).map((e) => e.name).sort();
  const defaults = names({});
  assert.ok(!defaults.includes('linux-notify'), 'Linux-only hidden by default');
  assert.ok(!defaults.includes('future-lab'), 'needs a newer Hermes: hidden by default');
  assert.ok(defaults.includes('mac-clock'), '"macos" counts as this Mac');
  assert.ok(names({ worksHere: false }).includes('linux-notify'));
  assert.deepEqual(names({ tier: 'official' }), ['alpha-tool', 'weather-brief']);
  assert.ok(names({ tier: 'community' }).includes('kitchen-timer'), 'an entry with no tier counts as community');
  assert.deepEqual(names({ category: 'voice' }), ['voice-studio']);
  assert.deepEqual(names({ category: m.UNCATEGORIZED }), ['plant-care']);
  assert.deepEqual(names({ installedOnly: true }), ['csv-tools', 'weather-brief']);
  assert.deepEqual(names({ updatesOnly: true }), ['csv-tools']);
  const counts = m.facetCounts(catalog.entries, {});
  assert.equal(counts.tiers.official, 2);
  assert.equal(counts.tiers.all, 7, 'counts follow the other facets (works here on)');
  assert.equal(counts.categories.desktop, 1);
  assert.equal(counts.categories[m.UNCATEGORIZED], 1);
  assert.equal(m.facetCounts(catalog.entries, { worksHere: false }).categories.desktop, 2);
});

test('removed entries: shown last with no facet, hidden by facets, searchable by name', () => {
  const catalog = m.normalizeCatalog(PAYLOAD);
  const view = m.viewOf(catalog, {});
  assert.equal(view.at(-1).name, 'coin-miner-helper');
  assert.ok(!m.viewOf(catalog, { tier: 'official' }).some((e) => e.removed));
  assert.ok(!m.viewOf(catalog, { installedOnly: true }).some((e) => e.removed));
  assert.deepEqual(m.viewOf(catalog, { query: 'coin' }).map((e) => e.name), ['coin-miner-helper']);
});

test('sort: Recommended = tier rank then title; Name; Category', () => {
  const catalog = m.normalizeCatalog(PAYLOAD);
  const rec = m.sortEntries(catalog.entries, 'recommended').map((e) => e.name);
  assert.deepEqual(rec.slice(0, 3), ['alpha-tool', 'weather-brief', 'csv-tools'], 'official (A→Z), then verified');
  assert.equal(rec.indexOf('kitchen-timer') > rec.indexOf('csv-tools'), true);
  const byName = m.sortEntries(catalog.entries, 'name').map((e) => e.title);
  assert.deepEqual(byName, [...byName].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  const byCat = m.sortEntries(catalog.entries, 'category').map((e) => e.category);
  assert.equal(byCat[0], 'tools');
  assert.equal(byCat.at(-1), m.UNCATEGORIZED);
  assert.ok(byCat.indexOf('desktop') > byCat.indexOf('general'));
});

test('stored filters are normalised; filtersActive ignores sort', () => {
  assert.deepEqual(m.normalizeFilters({ tier: 'bogus', category: 'voice', sort: 'stars', worksHere: false, query: 42 }),
    { query: '', tier: 'all', category: 'voice', installedOnly: false, updatesOnly: false, worksHere: false, sort: 'recommended' });
  assert.equal(m.filtersActive({}), false);
  assert.equal(m.filtersActive({ sort: 'name' }), false);
  assert.equal(m.filtersActive({ query: 'x' }), true);
  assert.equal(m.filtersActive({ worksHere: false }), true);
});

test('summarize counts total, installed and updates', () => {
  const catalog = m.normalizeCatalog(PAYLOAD);
  assert.deepEqual(m.summarize(catalog), { total: 9, installed: 2, updates: 1, removed: 1 });
  assert.deepEqual(m.summarize(null), { total: 0, installed: 0, updates: 0, removed: 0 });
});

test('a 3,000-entry catalog filters and sorts quickly', () => {
  const entries = Array.from({ length: 3000 }, (_, i) => raw(`gen-${i}`, { title: `Generated ${i}`, tier: ['community', 'verified', 'official'][i % 3], category: m.CATEGORIES[i % 9], tools: [`t${i % 17}`] }));
  const catalog = m.normalizeCatalog({ entries });
  const started = performance.now();
  for (let i = 0; i < 20; i += 1) m.viewOf(catalog, { query: `t${i % 17}`, sort: 'recommended' });
  assert.ok(performance.now() - started < 1500, 'twenty searches over 3,000 entries under 1.5 s');
});
