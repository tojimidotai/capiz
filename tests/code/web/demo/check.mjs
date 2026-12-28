// Quick checks without a browser: node tests/code/web/demo/check.mjs
// The string tables (names, no doubles, every error code has a text), the pure helpers of model.mjs, and 10,000 items.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import * as model from '../../../../Capiz/Web/studio/pages/code/model.mjs';
import strings from '../../../../Capiz/Web/studio/pages/code/strings.mjs';
import page from '../../../../Capiz/Web/studio/pages/code/strings-page.mjs';
import { SCENES, IDS } from './samples.mjs';

const folder = new URL('../../../../Capiz/Web/studio/pages/code/', import.meta.url);
const VIEWS = ['talk', 'composer', 'asks', 'start', 'side', 'abilities'];
let count = Object.keys(page).length;
for (const view of VIEWS) {
  const table = (await import(new URL(`strings-${view}.mjs`, folder))).default;
  for (const key of Object.keys(table)) assert.ok(key.startsWith(view), `strings-${view}.mjs: "${key}" has to start with "${view}"`);
  count += Object.keys(table).length;
}
for (const key of Object.keys(page)) assert.ok(!VIEWS.some((view) => key.startsWith(view)), `strings-page.mjs: "${key}" looks like a view's key`);
assert.equal(Object.keys(strings).length, count, 'two tables use the same key');
for (const [key, value] of Object.entries(strings)) {
  assert.ok(typeof value === 'string' ? value : value?.other && value?.one, `"${key}" has no text`);
}
const CODES = 'no_omp offline github_busy gone no_space bad_file no_checksum omlx_missing omlx_off omlx_other needs_key bad_key no_model no_memory busy folder_gone folder_denied folder_too_wide other_running too_many start_failed stopped_itself was_closed model_error too_long copy_failed copies_none session_lost back_failed back_partly ask_gone not_now need_click git_missing name_taken not_yours bad_request'.split(' ');
for (const code of CODES) assert.ok(strings[`error_${code}`], `no text for the error ${code}`);

// Every t('key') of a view exists, and nobody writes HTML.
for (const file of (await readdir(folder)).filter((name) => name.endsWith('.mjs') && !name.startsWith('strings'))) {
  const source = await readFile(new URL(file, folder), 'utf8');
  for (const [, key] of source.matchAll(/\bt\('([A-Za-z_]+)'/g)) assert.ok(strings[key], `${file}: t('${key}') has no text`);
  assert.ok(!/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML/.test(source), `${file} writes HTML`);
}

for (const [name, make] of Object.entries(SCENES)) assert.ok(make().phase, name);
const items = SCENES.long().snapshots[IDS.S1].items;
const from = performance.now();
const groups = model.byRequest(items);
const took = performance.now() - from;
assert.equal(groups.length, 400);
assert.ok(took < 50, `byRequest took ${took} ms`);
console.log(`ok: ${count} texts, ${Object.keys(SCENES).length} scenes, ${items.length} items grouped in ${took.toFixed(1)} ms`);
