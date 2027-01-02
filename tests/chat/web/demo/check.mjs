// Quick checks without a browser: node tests/chat/web/demo/check.mjs
// The string tables (names, no doubles, every error code has its text and button), no HTML from strings in the views, and the scenes.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { helpOf } from '../../../../Capiz/Web/studio/pages/local-chat/engine.mjs';
import strings from '../../../../Capiz/Web/studio/pages/local-chat/strings.mjs';
import talk from '../../../../Capiz/Web/studio/pages/local-chat/strings-talk.mjs';
import side from '../../../../Capiz/Web/studio/pages/local-chat/strings-side.mjs';
import { SCENES } from './samples.mjs';

const folder = new URL('../../../../Capiz/Web/studio/pages/local-chat/', import.meta.url);
const VIEWS = { talk: ['page', 'talk', 'composer', 'start'], side: ['list', 'find', 'side', 'menus', 'window'] };
for (const [name, table] of Object.entries({ talk, side })) {
  for (const key of Object.keys(table)) assert.ok(VIEWS[name].some((view) => key.startsWith(view)), `strings-${name}.mjs: "${key}" has to start with one of ${VIEWS[name].join(', ')}`);
}
for (const [key, value] of Object.entries(strings)) {
  for (const text of typeof value === 'string' ? [value] : [value?.one, value?.other]) {
    assert.ok(text?.trim(), `"${key}" has no text`);
    assert.ok(!/[\u2013\u2014!]/.test(text), `"${key}": no dashes and no exclamation marks`);
  }
}

const errors = JSON.parse(await readFile(new URL('../../contract/errors.json', import.meta.url), 'utf8'));
for (const { code, text, button, do: does } of errors) {
  assert.equal(strings[`error_${code}`], text, code);
  assert.equal(strings[`button_${code}`] ?? null, button, code);
  assert.equal(helpOf(code), does, code);
}

// Every t('key') exists, and nobody makes HTML of strings. prose.mjs has the one place, in a document without a window.
for (const file of (await readdir(folder, { recursive: true })).filter((name) => name.endsWith('.mjs') && !name.startsWith('strings'))) {
  const source = await readFile(new URL(file, folder), 'utf8');
  for (const [, key] of source.matchAll(/\bt\('([A-Za-z_]+)'/g)) assert.ok(key.endsWith('_') || strings[key], `${file}: t('${key}') has no text`);
  const html = [...source.matchAll(/\.(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write|createContextualFragment|\.srcdoc/g)].length;
  assert.equal(html, file === 'prose.mjs' ? 1 : 0, `${file} makes HTML of strings`);
  assert.ok(!/HSNative|ctx\.(?:api|app|scope)\b/.test(source) || ['index.mjs', 'engine.mjs'].includes(file), `${file} reaches past the engine`);
  // Only the page on the phone keeps something there: its key, how large the letters are, and for which version this tab was loaded anew. Nothing of a chat.
  const keeps = [...source.matchAll(/(?:localStorage|sessionStorage|indexedDB)(?:\.\w+)?/g)].map(([found]) => found).join(' ');
  assert.equal(keeps, { 'phone.mjs': 'localStorage.getItem localStorage.setItem sessionStorage.getItem sessionStorage.setItem indexedDB', 'phone-line.mjs': 'indexedDB' }[file] ?? '', `${file} keeps something in the browser`);
}
for (const [name, make] of Object.entries(SCENES)) assert.ok(make().world.talks, name);
console.log(`ok: ${Object.keys(strings).length} texts, ${errors.length} errors, ${Object.keys(SCENES).length} scenes`);
