// s3-integ (Stage 3, I3): the Stage 3 strings merged into en.mjs, the extended strings check, pets gone, ADS-2.
// Run: node --test tests/stage3/s3-integ/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = decodeURIComponent(new URL('../../../..', import.meta.url).pathname).replace(/\/$/, '');
const WEB = join(ROOT, 'Capiz/Web');
const S3 = join(HERE, '..');
const imp = (rel) => import(pathToFileURL(join(WEB, rel)).href);

test('check-strings (Stage 3) passes on the current en.mjs and every strings table, incl. G and H', () => {
  const run = spawnSync(process.execPath, [join(S3, 'check-strings.mjs')], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /✓ strings check passed/);
  assert.match(run.stdout, /sources: 30 tables/);
  const extra = /C \(Stage 3\): (\d+) literal calls under bound names/.exec(run.stdout);
  assert.ok(extra && Number(extra[1]) > 200, 'ts/rs/k calls scanned');
  assert.match(run.stdout, /G: \d+ literal studio\.core\.\* references checked/);
  assert.match(run.stdout, /H: 13 pet-only keys checked in 21 locale files/);
  assert.doesNotMatch(run.stdout, /^WARN /m);
});

test('check-strings (Stage 3) flags an unknown key under a bound team translator (negative self-test)', () => {
  const run = spawnSync(process.execPath, [join(S3, 'check-strings.mjs'), '--extra', join(S3, 'neg-sample-s3.mjs'), 'team/neg.mjs'], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /C unresolved: team\/neg\.mjs:3 ts\('definitelyNotATeamKey'\) \(tables studio\.team\)/);
  assert.match(run.stdout, /C dynamic key matches nothing: team\/neg\.mjs:3 ts\(`nope_/);
  assert.doesNotMatch(run.stdout, /shelfCaption/);
});

test('the Stage 2 merge path re-exports the Stage 3 merge (same 30 tables)', async () => {
  const s2 = await import(pathToFileURL(join(ROOT, 'tests/stage2/integ-merge/merge-strings.mjs')).href);
  const s3 = await import(pathToFileURL(join(S3, 'merge-strings.mjs')).href);
  const a = (await s2.collectSources()).map((s) => s.prefix);
  const b = (await s3.collectSources()).map((s) => s.prefix);
  assert.deepEqual(a, b);
  for (const p of ['studio.team', 'studio.card', 'studio.rooms', 'studio.composer', 'studio.extras', 'studio.kit', 'studio.core']) assert.ok(b.includes(p), p);
});

test('en.mjs carries every Stage 3 table with the module text (plurals as objects)', async () => {
  const en = (await imp('lib/locales/en.mjs')).default;
  const tables = [
    ['studio.team', (await imp('studio/team/strings-sidebar.mjs')).default],
    ['studio.card', (await imp('studio/team/strings-card.mjs')).default],
    ['studio.rooms', (await imp('studio/team/strings-rooms.mjs')).default],
    ['studio.composer', (await imp('native/composer-strings.mjs')).default],
    ['studio.extras', (await imp('native/extras-strings.mjs')).default],
  ];
  for (const [prefix, table] of tables) {
    assert.ok(Object.keys(table).length > 50, prefix);
    for (const [name, value] of Object.entries(table)) assert.deepEqual(en[`${prefix}.${name}`], value, `${prefix}.${name}`);
  }
  const { STUDIO_CORE_STRINGS } = await imp('lib/studio-core-strings.mjs');
  for (const [key, value] of Object.entries(STUDIO_CORE_STRINGS)) assert.deepEqual(en[key], value, key);
  assert.equal(en['studio.team.shelfCaption'], 'Direct chats');
  assert.equal(en['studio.kit.avatarWorking'], 'working');
  assert.equal(typeof en['studio.kit.paletteResults'], 'object');
  assert.equal(en['studio.system.componentLabel'], 'Source');
});

test('the 13 pet-only keys are gone from every locale; Routines delivery reads "Direct chat ({agent})" (ADS-2)', async () => {
  const dir = join(WEB, 'lib/locales');
  const files = readdirSync(dir).filter((n) => n.endsWith('.mjs'));
  assert.equal(files.length, 21);
  for (const name of files) {
    const text = readFileSync(join(dir, name), 'utf8');
    assert.doesNotMatch(text, /"bot_mode\.(?:animate_avatars|pet_[a-z_]+)"/, name);
  }
  const en = (await imp('lib/locales/en.mjs')).default;
  const routines = (await imp('studio/pages/routines/strings.mjs')).default;
  assert.equal(en['studio.routines.deliverBotChat'], 'Direct chat ({agent})');
  assert.equal(routines.deliverBotChat, 'Direct chat ({agent})');
});

test('the lib i18n runtime answers Stage 3 keys with placeholders and plurals', async () => {
  const { createI18nRuntime } = await imp('lib/i18n.mjs');
  const en = (await imp('lib/locales/en.mjs')).default;
  const runtime = createI18nRuntime({ documentRef: null, storageArea: null, storageEvents: null, loadMessages: async () => en });
  await runtime.init();
  assert.equal(runtime.t('studio.core.subtitleRoom', { count: 4 }), '4 agents');
  assert.equal(runtime.t('studio.kit.paletteResults', { count: 1 }), '1 result');
  assert.equal(runtime.t('studio.kit.paletteResults', { count: 3 }), '3 results');
  const { tStudio } = await imp('lib/studio-core-strings.mjs');
  assert.equal(tStudio('studio.core.startNewChat', { name: 'Desk' }, runtime.t), 'New chat with Desk');
});
