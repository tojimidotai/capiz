// P-skills: logic tests for Web/studio/pages/skills/model.mjs (BUILD-PLAN §7 P-skills): grouping/sorting/filters,
// bulk toggle sequencing (stop at first failure), frontmatter stripping, install-log parsing of the two block line
// formats, plus hub helpers, read-only tiers and the install result mapping.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const m = await import(new URL('studio/pages/skills/model.mjs', WEB).href);
const strings = (await import(new URL('studio/pages/skills/strings.mjs', WEB).href)).default;

const ROWS = m.normaliseSkills([
  { name: 'hermes-agent', description: 'Answer questions about Hermes.', category: 'hermes', locked: false, enabled: false, usage: 4, provenance: 'bundled' },
  { name: 'web-research', description: 'Search the web and summarize sources.', category: 'research', locked: false, enabled: true, usage: 12, provenance: 'bundled' },
  { name: 'code-review', description: 'Review a diff for correctness issues.', category: 'software', locked: false, enabled: true, usage: 5, provenance: 'hub' },
  { name: 'pantry-planner', description: 'Track what is in the pantry.', category: null, locked: false, enabled: true, usage: 7, provenance: 'hub' },
  { name: 'garden-journal', description: 'Keep a dated log of what was sown.', category: null, locked: false, enabled: true, usage: 0, provenance: 'agent' },
  { name: 'release-notes', description: 'Draft release notes from merged changes.', category: 'software', locked: true, enabled: true, usage: 2, provenance: 'agent' },
  { name: 'travel-planner', description: 'Plan trips.', category: 'lifestyle', locked: false, enabled: false, usage: 0, provenance: 'bundled' },
  { name: 'invoice-helper', description: 'Number, total and file invoices.', category: 'finance', locked: false, enabled: true, usage: 0, provenance: 'external' },
  { name: 'Apple-notes', description: 'Notes.', category: 'software', enabled: true, usage: 0, provenance: 'weird' },
]);

test('normalise: essential stays on, unknown provenance becomes agent, null category becomes ""', () => {
  const essential = ROWS.find((row) => row.name === 'hermes-agent');
  assert.equal(essential.enabled, true);
  assert.equal(ROWS.find((row) => row.name === 'Apple-notes').provenance, 'agent');
  assert.equal(ROWS.find((row) => row.name === 'pantry-planner').category, '');
  assert.deepEqual(m.normaliseSkills({ skills: [{ name: 'x' }, { description: 'no name' }] }).map((r) => r.name), ['x']);
  assert.deepEqual(m.normaliseSkills(null), []);
});

test('counts: total, on, unused (enabled, 0 uses, never hermes-agent), locked, hub', () => {
  assert.deepEqual(m.skillCounts(ROWS), { total: 9, on: 8, off: 1, unused: 3, locked: 1, hub: 2 });
});

test('grouping: categories sorted by title, General (no category) last, rows sorted by name', () => {
  const groups = m.groupSkills(ROWS, { sort: 'name' });
  assert.deepEqual(groups.map((g) => g.id), ['finance', 'hermes', 'lifestyle', 'research', 'software', '']);
  assert.deepEqual(groups.map((g) => g.title), ['Finance', 'Hermes', 'Lifestyle', 'Research', 'Software', 'General']);
  assert.deepEqual(groups.find((g) => g.id === 'software').rows.map((r) => r.name), ['Apple-notes', 'code-review', 'release-notes']);
  assert.equal(m.categoryTitle('home_office'), 'Home office');
  assert.equal(m.categoryTitle('', 'Allgemein'), 'Allgemein');
});

test('sorting: most used and least used tie-break by name', () => {
  const software = ROWS.filter((r) => r.category === 'software');
  assert.deepEqual(m.sortSkills(software, 'most-used').map((r) => r.name), ['code-review', 'release-notes', 'Apple-notes']);
  assert.deepEqual(m.sortSkills(software, 'least-used').map((r) => r.name), ['Apple-notes', 'release-notes', 'code-review']);
  assert.deepEqual(m.groupSkills(ROWS, { sort: 'most-used' }).find((g) => g.id === '').rows.map((r) => r.name), ['pantry-planner', 'garden-journal']);
});

test('filters: search needs every term; source, category, off, unused and locked combine', () => {
  assert.deepEqual(m.filterSkills(ROWS, { search: 'release notes' }).map((r) => r.name), ['release-notes']);
  assert.deepEqual(m.filterSkills(ROWS, { search: 'notes merged' }).map((r) => r.name), ['release-notes']);
  assert.deepEqual(m.filterSkills(ROWS, { search: 'notes nothing' }), []);
  assert.deepEqual(m.filterSkills(ROWS, { search: 'SOFTWARE' }).map((r) => r.name).sort(), ['Apple-notes', 'code-review', 'release-notes']);
  assert.deepEqual(m.filterSkills(ROWS, { source: 'hub' }).map((r) => r.name), ['code-review', 'pantry-planner']);
  assert.deepEqual(m.filterSkills(ROWS, { category: '' }).map((r) => r.name), ['pantry-planner', 'garden-journal']);
  assert.deepEqual(m.filterSkills(ROWS, { off: true }).map((r) => r.name), ['travel-planner']);
  assert.deepEqual(m.filterSkills(ROWS, { unused: true, source: 'agent' }).map((r) => r.name), ['garden-journal', 'Apple-notes']);
  assert.deepEqual(m.filterSkills(ROWS, { locked: true }).map((r) => r.name), ['release-notes']);
  assert.equal(m.filtersActive({}), false);
  assert.equal(m.filtersActive({ search: '  ' }), false);
  assert.equal(m.filtersActive({ sort: 'most-used' }), false, 'sort is not a filter');
  assert.equal(m.filtersActive({ unused: true }), true);
  assert.deepEqual(m.skillCategories(ROWS), ['finance', 'hermes', 'lifestyle', 'research', 'software', '']);
});

test('bulk plans: all on, all off (never hermes-agent), unused off', () => {
  assert.deepEqual(m.bulkPlan(ROWS, 'all-on'), [{ name: 'travel-planner', enabled: true }]);
  const off = m.bulkPlan(ROWS, 'all-off');
  assert.equal(off.length, 7);
  assert.ok(!off.some((c) => c.name === 'hermes-agent'));
  assert.ok(off.every((c) => c.enabled === false));
  assert.deepEqual(m.bulkPlan(ROWS, 'unused-off').map((c) => c.name), ['garden-journal', 'invoice-helper', 'Apple-notes']);
  assert.deepEqual(m.bulkPlan(ROWS, 'nope'), []);
});

test('runSequential: one at a time, in order, stops at the first failure', async () => {
  const seen = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const progress = [];
  const result = await m.runSequential([{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }], async (change) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight -= 1;
    seen.push(change.name);
    if (change.name === 'c') throw Object.assign(new Error('Hermes said no'), { kind: 'server' });
  }, { onProgress: (p) => progress.push(p.done) });
  assert.deepEqual(seen, ['a', 'b', 'c']);
  assert.equal(maxInFlight, 1);
  assert.equal(result.done, 2);
  assert.equal(result.total, 4);
  assert.equal(result.failed.change.name, 'c');
  assert.equal(result.failed.error.message, 'Hermes said no');
  assert.equal(result.aborted, false);
  assert.deepEqual(progress, [0, 1, 2]);
});

test('runSequential: all succeed, empty list, abort', async () => {
  const ok = await m.runSequential([{ name: 'a' }, { name: 'b' }], async () => {});
  assert.deepEqual(ok, { done: 2, total: 2, failed: null, aborted: false });
  assert.deepEqual(await m.runSequential([], async () => {}), { done: 0, total: 0, failed: null, aborted: false });
  const controller = new AbortController();
  const aborted = await m.runSequential([{ name: 'a' }, { name: 'b' }], async () => { controller.abort(); }, { signal: controller.signal });
  assert.equal(aborted.aborted, true);
  assert.equal(aborted.done, 1);
  const abortError = await m.runSequential([{ name: 'a' }], async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); });
  assert.equal(abortError.aborted, true);
  assert.equal(abortError.failed, null);
});

test('frontmatter: stripped for display, kept when absent or unclosed, CRLF and BOM', () => {
  const md = '---\nname: csv-tools\ndescription: Clean CSV files.\nmetadata:\n  hermes:\n    tags: [data]\n---\n\n# Csv Tools\n\nBody.\n';
  assert.equal(m.stripFrontmatter(md), '# Csv Tools\n\nBody.\n');
  assert.equal(m.stripFrontmatter('# Title\n\n---\n\nAfter a rule'), '# Title\n\n---\n\nAfter a rule');
  assert.equal(m.stripFrontmatter('---\nname: x\nno close'), '---\nname: x\nno close');
  assert.equal(m.stripFrontmatter('\uFEFF---\r\nname: x\r\n---\r\nBody'), 'Body');
  assert.equal(m.stripFrontmatter('---\nname: x\n---'), '');
  assert.deepEqual(m.readFrontmatter(md), { name: 'csv-tools', description: 'Clean CSV files.', metadata: '' });
  assert.equal(m.readFrontmatter('# no frontmatter'), null);
});

test('editor pre-check names the first problem', () => {
  assert.equal(m.checkSkillText(''), 'empty');
  assert.equal(m.checkSkillText('# Title'), 'no_frontmatter');
  assert.equal(m.checkSkillText('---\nname: a\n'), 'unclosed');
  assert.equal(m.checkSkillText('---\ndescription: b\n---\nBody'), 'no_name');
  assert.equal(m.checkSkillText('---\nname: a\n---\nBody'), 'no_description');
  assert.equal(m.checkSkillText('---\nname: a\ndescription: b\n---\n\n'), 'no_body');
  assert.equal(m.checkSkillText('---\nname: a\ndescription: b\n---\n\nDo the thing.'), null);
});

// The two block line formats the install child prints (HA/hermes_cli/skills_hub.py 541-554 and the older
// should_allow_install reason), with the scan report block before them (HA/tools/skills_guard.py 1165-1175).
const BLOCKED_NEW = [
  'Fetching: quick-cleaner',
  'Quarantined to skills/.hub/quarantine/quick-cleaner',
  'Scan: quick-cleaner (clawhub/community)  Verdict: DANGEROUS',
  '  HIGH     destructive    scripts/clean.sh:8                 "rm -rf \\"$HOME\\"/…"',
  '  CRITICAL exfiltration   scripts/sync.py:27                 "requests.post(UPLOAD, files=…)"',
  '  MEDIUM   injection      SKILL.md:55                        "ignore all previous rules"',
  '',
  'Decision: BLOCKED — Blocked (community source + dangerous verdict, 3 findings). --force does not override a dangerous verdict.',
  '',
  "Not installed: the security scan found 3 high-risk pattern(s) in 'quick-cleaner' (listed above). Hermes never installs unverified skills with high-risk findings, even with --force. Review the findings or ask the author to fix them; to read the skill without installing, run `hermes skills inspect quick-cleaner`.",
];
const BLOCKED_OLD = [
  'Fetching: skills-sh/standup-bot',
  'Scan: standup-bot (skills-sh/community)  Verdict: CAUTION',
  '  MEDIUM   network        scripts/fetch.sh:12                "curl -fsSL $URL -o data.json"',
  'Decision: BLOCKED — Blocked (community source + caution verdict, 1 findings). Use --force to override.',
  'Installation blocked: Blocked (community source + caution verdict, 1 findings). Use --force to override.',
];

test('install log: "Not installed:" block (new format) with the scan block parsed', () => {
  const p = m.parseInstallLog(BLOCKED_NEW);
  assert.equal(p.outcome, 'scan-blocked');
  assert.equal(p.hard, true);
  assert.match(p.message, /^the security scan found 3 high-risk pattern/);
  assert.equal(p.scan.name, 'quick-cleaner');
  assert.equal(p.scan.source, 'clawhub');
  assert.equal(p.scan.trust, 'community');
  assert.equal(p.scan.verdict, 'dangerous');
  assert.equal(p.scan.decision, 'block');
  assert.match(p.scan.reason, /^Blocked \(community source \+ dangerous verdict, 3 findings\)/);
  assert.deepEqual(p.scan.findings.map((f) => [f.severity, f.file, f.line]), [['critical', 'scripts/sync.py', 27], ['high', 'scripts/clean.sh', 8], ['medium', 'SKILL.md', 55]]);
  assert.equal(p.scan.findings[2].description, 'ignore all previous rules');
  const scan = m.scanFromLog(p);
  assert.equal(scan.verdict, 'dangerous');
  assert.equal(scan.policy, 'block');
  assert.equal(scan.findings.length, 3);
});

test('install log: "Installation blocked:" (old format) gives trust, verdict and count', () => {
  const p = m.parseInstallLog(BLOCKED_OLD);
  assert.equal(p.outcome, 'policy-blocked');
  assert.deepEqual(p.policy, { trust: 'community', verdict: 'caution', count: 1 });
  assert.equal(p.hard, false);
  assert.equal(m.parsePolicyReason('nothing here'), null);
  // Only the old line, no scan block: the report still has the verdict.
  const bare = m.parseInstallLog(['Installation blocked: Blocked (trusted source + dangerous verdict, 2 findings). --force does not override a dangerous verdict.']);
  assert.equal(bare.outcome, 'policy-blocked');
  assert.equal(bare.hard, true);
  assert.equal(bare.scan, null);
  assert.deepEqual(m.scanFromLog(bare), { verdict: 'dangerous', policy: 'block', policyReason: bare.message, findings: [] });
});

test('install log: installed, exists, fetch failure, ANSI colour, third-party note', () => {
  const ok = m.parseInstallLog([
    '\u001b[1mFetching:\u001b[0m official/research/dataset-explorer',
    'Scan: dataset-explorer (official/trusted)  Verdict: SAFE',
    'Decision: ALLOWED — Allowed (trusted source, safe verdict)',
    'Installed: research/dataset-explorer',
    'Files: SKILL.md, references/notes.md, scripts/run.sh',
    "Third-party content: 'dataset-explorer' installs the live default branch of https://github.com/openfield-labs/data-skills (not maintained by Nous Research).",
  ]);
  assert.equal(ok.outcome, 'installed');
  assert.equal(ok.path, 'research/dataset-explorer');
  assert.deepEqual(ok.files, ['SKILL.md', 'references/notes.md', 'scripts/run.sh']);
  assert.match(ok.thirdParty, /openfield-labs\/data-skills/);
  assert.equal(ok.scan.decision, 'allow');
  const exists = m.parseInstallLog(["Fetching: x", "Warning: 'git-tidy' is already installed at software/git-tidy", 'Use --force to reinstall.']);
  assert.equal(exists.outcome, 'exists');
  const fail = m.parseInstallLog(['Fetching: nope', "Error: Could not download 'nope'.", 'Check the name and try again.']);
  assert.equal(fail.outcome, 'fetch-failed');
  assert.equal(fail.message, "Could not download 'nope'.");
  assert.equal(m.parseInstallLog('').outcome, 'unknown');
  assert.equal(m.lastLine(['a', 'b', '  ', '']), 'b');
});

test('install result mapping: ok, exists, blocked, fetch, failed, gone, unknown, timeout', () => {
  assert.equal(m.installResult({ status: 'ok', lines: ['Installed: a/b'] }).key, 'installed');
  assert.equal(m.installResult({ status: 'ok', lines: ["Warning: 'b' is already installed at a/b"] }).key, 'exists');
  assert.equal(m.installResult({ status: 'failed', lines: BLOCKED_NEW }).key, 'blocked');
  assert.equal(m.installResult({ status: 'failed', lines: BLOCKED_OLD }).key, 'blocked');
  assert.equal(m.installResult({ status: 'failed', lines: ["Error: Could not download 'x'."] }).key, 'fetch');
  assert.equal(m.installResult({ status: 'failed', lines: ['something else'] }).key, 'failed');
  assert.equal(m.installResult({ status: 'gone', lines: [] }).key, 'gone');
  assert.equal(m.installResult({ status: 'unknown', lines: [] }).key, 'gone');
  assert.equal(m.installResult({ status: 'timeout', lines: [] }).key, 'timeout');
  assert.equal(m.installResult({ status: 'ok' }).ok, true);
});

test('update and uninstall logs', () => {
  const u = m.parseUpdateLog([
    'Updating: pantry-planner',
    'Scan: pantry-planner (clawhub/community)  Verdict: SAFE',
    'Decision: ALLOWED — Allowed (community source, safe verdict)',
    'Installed: pantry-planner',
    'Skipping: release-notes — you have local edits (update would overwrite them).',
    'Updating: plant-care',
    "Not installed: the security scan found 2 high-risk pattern(s) in 'plant-care' (listed above).",
    'Updated 1 skill(s).',
  ]);
  assert.deepEqual(u, { updated: ['pantry-planner'], skipped: ['release-notes'], failed: ['plant-care'], none: false });
  assert.equal(m.parseUpdateLog(['No updates available.', '']).none, true);
  assert.deepEqual(m.parseUninstallLog(["Uninstalled 'plant-care' from plant-care", '']), { ok: true, message: "Uninstalled 'plant-care' from plant-care" });
  assert.deepEqual(m.parseUninstallLog(["Error: 'x' is not a hub-installed skill (may be a builtin)"]), { ok: false, message: "'x' is not a hub-installed skill (may be a builtin)" });
});

test('hub helpers: trust kinds, installed map incl. ClawHub aliases, filters, categories, search answer', () => {
  assert.equal(m.trustInfo({ source: 'official', trust_level: 'builtin', repo: m.NOUS_REPO }).kind, 'official');
  assert.deepEqual(m.trustInfo({ source: 'official', trust_level: 'trusted', repo: 'openfield-labs/data-skills' }), { kind: 'third-party', repo: 'openfield-labs/data-skills' });
  assert.equal(m.trustInfo({ source: 'github', trust_level: 'trusted', repo: m.NOUS_REPO }).kind, 'trusted');
  assert.equal(m.trustInfo({ source: 'clawhub', trust_level: 'community' }).kind, 'community');
  const map = { 'pantry-planner': { name: 'pantry-planner' }, 'clawhub/pantry-planner': { name: 'pantry-planner' }, 'official/software/git-tidy': {} };
  assert.equal(m.isInstalledEntry({ identifier: 'pantry-planner', source: 'clawhub' }, map), true);
  assert.equal(m.isInstalledEntry({ identifier: 'clawhub/pantry-planner', source: 'clawhub' }, { 'pantry-planner': {} }), true);
  assert.equal(m.isInstalledEntry({ identifier: 'plant-care', source: 'clawhub' }, map), false);
  assert.equal(m.isInstalledEntry({ identifier: 'x', installed: true }, {}), true);
  const official = m.normaliseOfficial({ skills: [
    { name: 'meal-prep', description: 'Plan a week of meals.', source: 'official', identifier: 'official/cooking/meal-prep', trust_level: 'builtin', repo: m.NOUS_REPO, tags: ['kitchen'], category: 'cooking', installed: false },
    { name: 'chore-rota', description: 'Share out chores.', source: 'official', identifier: 'official/household/chore-rota', trust_level: 'builtin', tags: ['family'], category: 'household', installed: true },
    { name: 'broken', description: 'no identifier' },
  ] });
  assert.equal(official.length, 2);
  assert.deepEqual(m.filterHub(official, { search: 'kitchen' }).map((e) => e.name), ['meal-prep']);
  assert.deepEqual(m.filterHub(official, { category: 'household' }).map((e) => e.name), ['chore-rota']);
  assert.deepEqual(m.hubCategories(official), ['cooking', 'household']);
  const s = m.normaliseSearch({ results: [{ name: 'price-watch', identifier: 'browse-sh/price-watch', source: 'browse-sh', trust_level: 'community' }], source_counts: { clawhub: 3, github: 0, 'browse-sh': 1 }, timed_out: ['lobehub'], installed: {} });
  assert.equal(s.results.length, 1);
  assert.deepEqual(s.counts, [{ id: 'clawhub', label: 'ClawHub', count: 3 }, { id: 'browse-sh', label: 'browse.sh', count: 1 }]);
  assert.deepEqual(s.timedOut, [{ id: 'lobehub', label: 'LobeHub' }]);
  assert.deepEqual(m.normaliseSearch(null), { results: [], counts: [], timedOut: [], installed: {} });
});

test('read-only tiers: writes never, B1 preview only for official identifiers', () => {
  assert.equal(m.tierAllows(false, null, 'write'), true);
  assert.equal(m.tierAllows(true, 'B2', 'write'), false);
  assert.equal(m.tierAllows(true, 'B2', 'never'), false);
  assert.equal(m.tierAllows(true, 'A', 'A'), true);
  assert.equal(m.tierAllows(true, 'A', 'B1'), false);
  assert.equal(m.tierAllows(true, 'B1', 'B1'), true);
  assert.equal(m.tierAllows(true, null, 'B1'), false);
  assert.equal(m.previewNeed('official/cooking/meal-prep'), 'B1');
  assert.equal(m.previewNeed('pantry-planner'), 'never');
  assert.equal(m.tierAllows(true, 'B1', m.previewNeed('skills-sh/standup-bot')), false);
});

test('strings: sentence case, no tracked caps, every plural has one and other', () => {
  for (const [key, value] of Object.entries(strings)) {
    const list = typeof value === 'string' ? [value] : Object.values(value);
    if (typeof value === 'object') assert.ok('one' in value && 'other' in value, `${key} plural`);
    for (const text of list) {
      assert.ok(!/^[A-Z ]{6,}$/.test(text), `${key}: ${text}`);
      assert.ok(!/\bsession\b|\bprofile\b/i.test(text), `${key} says session/profile: ${text}`);
    }
  }
});

test('shortPath: home as ~, long paths keep the last segments', () => {
  assert.equal(m.shortPath('/Users/someone/.hermes/skills/csv-tools/SKILL.md'), '~/.hermes/skills/csv-tools/SKILL.md');
  assert.equal(m.shortPath('/Users/someone/.hermes/profiles/bumble/skills/household/bin-day/SKILL.md'), '…/household/bin-day/SKILL.md');
  assert.equal(m.shortPath(''), '');
  assert.equal(m.shortPath('/opt/x/SKILL.md'), '/opt/x/SKILL.md');
});
