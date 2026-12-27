// s3-integ (Stage 3, I3): checks for the studio.* strings in Capiz/Web/lib/locales/en.mjs.
// A copy of tests/stage2/integ-merge/check-strings.mjs (the Stage 2 path now runs this file), extended for Stage 3:
// the Stage 3 tables (team, card, rooms, composer, extras, kit, core) come from ./merge-strings.mjs; C also scans the
// translators bound with pageStrings(…) under any name (ts, rs, k …), names imported from a sibling module that binds
// them, and Web/native/*.mjs (bound names only); G checks every literal 'studio.core.*' key in Web code against
// lib/studio-core-strings.mjs; H checks that the 13 pet-only keys are gone from every locale.
// Usage: node check-strings.mjs [--verbose]
// A. every strings-module default (and code fallback) is in en.mjs with the same text (plural objects equal)
// B. no duplicate keys in en.mjs (source text) or inside a strings module; no conflicting values across sources
// C. every literal translator call in Web/studio/** resolves to a key of the right table (static scan);
//    template-literal keys must match at least one key by prefix/suffix
// D. no obsolete studio.* key in en.mjs (not produced by a source and not referenced literally in Web code);
//    the dropped placeholder keys are gone
// E. chat-core's reverse lookup (translateText) maps every pre-existing English message to the same key as before
// F. plural objects have 'other'; placeholders in a plural's forms agree
// Prints a summary; exit 1 on any failure. Unused module keys are reported (warning only: dynamic keys exist).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectSources, collectCodeFallbacks, same } from './merge-strings.mjs';

const ROOT = decodeURIComponent(new URL('../../..', import.meta.url).pathname).replace(/\/$/, '');
const WEB = join(ROOT, 'Capiz/Web');
const EN_FILE = join(WEB, 'lib/locales/en.mjs');
const verbose = process.argv.includes('--verbose');
const failures = [];
const warnings = [];
const fail = (m) => failures.push(m);
const warn = (m) => warnings.push(m);

const EN = (await import(pathToFileURL(EN_FILE).href + `?t=${Date.now()}`)).default;
const sources = await collectSources();
const fallbacks = collectCodeFallbacks();

// ---------- A + B (values) ----------
const expected = new Map();
for (const src of sources) {
  for (const [name, value] of Object.entries(src.table)) {
    const key = `${src.prefix}.${name}`;
    if (expected.has(key) && !same(expected.get(key).value, value)) fail(`B conflict ${key}: ${expected.get(key).from} vs ${src.file}`);
    expected.set(key, { value, from: `${src.file}#${src.exportName}` });
  }
}
for (const fb of fallbacks) {
  if (expected.has(fb.key) && !same(expected.get(fb.key).value, fb.value)) fail(`B conflict ${fb.key}: ${expected.get(fb.key).from} vs ${fb.file}`);
  if (!expected.has(fb.key)) expected.set(fb.key, { value: fb.value, from: fb.file });
}
let aOk = 0;
for (const [key, { value, from }] of expected) {
  if (!Object.hasOwn(EN, key)) fail(`A missing in en.mjs: ${key} (${from})`);
  else if (!same(EN[key], value)) fail(`A differs: ${key}: en ${JSON.stringify(EN[key])} vs ${from} ${JSON.stringify(value)}`);
  else aOk += 1;
}

// ---------- B (duplicate keys in source text) ----------
const enText = readFileSync(EN_FILE, 'utf8');
const seen = new Map();
for (const m of enText.matchAll(/^ {2}("(?:\\.|[^"\\])*")\s*:/gm)) {
  const key = JSON.parse(m[1]);
  seen.set(key, (seen.get(key) || 0) + 1);
}
const dupEn = [...seen].filter(([, n]) => n > 1);
for (const [k, n] of dupEn) fail(`B duplicate key in en.mjs: ${k} ×${n}`);
for (const src of sources) {
  const whole = readFileSync(join(WEB, src.file), 'utf8');
  // Find the object literal of this export and count its 2-space-indented keys. A table may be put together from
  // strings-*.mjs files next to it (pages/code), and from modules that bring their own texts along as STRINGS
  // (pages/local-chat): then the literals are there.
  const head = src.head || (src.exportName === 'default' ? 'export default {' : `export const ${src.exportName} = {`);
  const parts = [...whole.matchAll(/^import (?:\w+ from '\.\/(strings-[\w-]+\.mjs)'|\{ STRINGS as \w+ \} from '\.\/([\w/-]+\.mjs)');$/gm)]
    .map((m) => ({ head: m[1] ? head : 'export const STRINGS = {', text: readFileSync(join(WEB, dirname(src.file), m[1] ?? m[2]), 'utf8') }));
  const texts = parts.length ? parts : [{ head, text: whole }];
  const without = texts.find((part) => !part.text.includes(part.head));
  if (without) { fail(`B cannot find ${without.head} in ${src.file}`); continue; }
  const body = texts.map(({ head: start, text }) => {
    const at = text.indexOf(start);
    return text.slice(at + start.length, text.indexOf(src.close || '\n};', at));
  }).join('\n');
  const names = new Map();
  for (const m of body.matchAll(/^ {2}(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|([A-Za-z_$][\w$]*))\s*:/gm)) {
    let name = m[1] ?? m[2] ?? m[3];
    if (src.namePrefix && name.startsWith(src.namePrefix)) name = name.slice(src.namePrefix.length);
    names.set(name, (names.get(name) || 0) + 1);
  }
  for (const [n, c] of names) if (c > 1) fail(`B duplicate name in ${src.file}#${src.exportName}: ${n} ×${c}`);
  const count = Object.keys(src.table).length;
  if (names.size !== count) warn(`B ${src.file}#${src.exportName}: scanned ${names.size} names, module has ${count}`);
}

// ---------- F ----------
const placeholders = (s) => [...String(s).matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map((m) => m[1]).filter((n) => n !== 'count').sort().join(',');
for (const [key, { value }] of expected) {
  if (value && typeof value === 'object') {
    if (typeof value.other !== 'string') fail(`F plural without other: ${key}`);
    const forms = Object.values(value).map(placeholders);
    if (new Set(forms).size > 1) warn(`F plural forms use different placeholders: ${key} ${JSON.stringify(value)}`);
  }
}

// ---------- C: static scan of translator calls ----------
const tables = new Map();  // prefix -> Set(names)
for (const src of sources) tables.set(src.prefix, new Set(Object.keys(src.table)));
const studioDir = join(WEB, 'studio');
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name);
  return statSync(p).isDirectory() ? walk(p) : (name.endsWith('.mjs') ? [p] : []);
});
const used = new Map();     // prefix -> Set(names) referenced literally
const dynamic = new Map();  // prefix -> [patterns]
const markUsed = (prefix, name) => { if (!used.has(prefix)) used.set(prefix, new Set()); used.get(prefix).add(name); };
const CALL = /(?<![\w$.])((?:ctx|env|this|context|deps|opts|options|o|p|page|state|host|api)\.)?(t|c|n|s|common|tt|T|tab|text|tOr)\(\s*('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)/g;
let calls = 0;
let dynCalls = 0;
const fileReport = [];
// --extra <file> <as-rel-path>: scan one more file as if it lived at Web/studio/<as-rel-path> (negative self-test)
const extraAt = process.argv.indexOf('--extra');
const scanList = walk(studioDir).sort().map((f) => [f, relative(studioDir, f)]);
// Stage 3: Web/native/*.mjs, scanned for translators bound with pageStrings(…) only (rel 'native/<file>').
const nativeDir = join(WEB, 'native');
for (const name of readdirSync(nativeDir).filter((n) => n.endsWith('.mjs')).sort()) scanList.push([join(nativeDir, name), `native/${name}`]);
// Stage 3: pageStrings bindings under any name, per file, so a sibling module's import resolves (room-sheets ← room-bar).
const fileBindings = new Map();   // absolute path -> Map(name -> prefix)
const bindingsOf = (file) => {
  if (fileBindings.has(file)) return fileBindings.get(file);
  const out = new Map();
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { /* missing sibling */ }
  for (const m of text.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*pageStrings\(\s*'([^']+)'/g)) out.set(m[1], `studio.${m[2]}`);
  fileBindings.set(file, out);
  return out;
};
const DEFAULT_NAMES = new Set(['t', 'c', 'n', 's', 'common', 'tt', 'T', 'tab', 'text', 'tOr']);
let extraCalls = 0;
if (extraAt > 0) scanList.push([process.argv[extraAt + 1], process.argv[extraAt + 2]]);
for (const [file, rel] of scanList) {
  if (/(^|\/)strings\.mjs$/.test(rel) || /(^|\/)(strings-[\w-]+|[\w-]+-strings)\.mjs$/.test(rel) || rel === 'i18n.mjs') continue;
  const isNative = rel.startsWith('native/');
  const text = readFileSync(file, 'utf8');
  // Which table does each translator name use in this file?
  const pageMatch = /^pages\/([^/]+)\/(?:(mcp|graph)\/)?/.exec(rel);
  let pagePrefix = pageMatch ? `studio.${pageMatch[1]}` : null;
  const tabPrefix = pageMatch && pageMatch[2] ? `studio.${pageMatch[1]}.${pageMatch[2]}` : null;
  if (rel.startsWith('pages/_placeholder/')) pagePrefix = 'studio.common';
  // Explicit bindings in the file: const t = pageStrings('x', …) / commonStrings() / navStrings() / shellStrings()
  const bind = new Map();
  for (const m of text.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*pageStrings\(\s*'([^']+)'/g)) bind.set(m[1], `studio.${m[2]}`);
  for (const m of text.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*commonStrings\(\)/g)) bind.set(m[1], 'studio.common');
  for (const m of text.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*navStrings\(\)/g)) bind.set(m[1], 'studio.nav');
  for (const m of text.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*shellStrings\(\)/g)) bind.set(m[1], 'studio.shell');
  // Destructured: const { t, common: c } = ctx / env
  for (const m of text.matchAll(/\{([^{}]*)\}\s*=\s*(?:ctx|env|context|deps)\b/g)) {
    for (const part of m[1].split(',')) {
      const [left, right] = part.split(':').map((x) => x && x.trim().replace(/\s*=.*$/, ''));
      const local = right || left;
      if (left === 'common') bind.set(local, 'studio.common');
      if (left === 't' && !bind.has(local)) bind.set(local, null); // page/tab table, resolved below
    }
  }
  const resolvePrefixes = (qual, name) => {
    if (bind.has(name) && bind.get(name)) return [bind.get(name)];
    if (name === 'common' || (qual && name === 'c')) return ['studio.common'];
    if (name === 'c' && !bind.has('c')) return ['studio.common'];
    if (name === 'n' && rel === 'shell.mjs') return ['studio.nav'];
    if (name === 's' && rel === 'shell.mjs') return ['studio.shell'];
    // page/tab translator
    const out = [];
    if (qual === 'ctx.' || qual === 'env.') { if (pagePrefix) out.push(pagePrefix); if (tabPrefix) out.push(tabPrefix); }
    else { if (tabPrefix) out.push(tabPrefix); if (pagePrefix) out.push(pagePrefix); }
    return out;
  };
  // Stage 3: names imported from a sibling module that binds them with pageStrings (import { rs } from './room-bar.mjs')
  for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'(\.\.?\/[\w./-]+\.mjs)'/g)) {
    const target = join(dirname(file), m[2]);
    const theirs = bindingsOf(target);
    for (const part of m[1].split(',')) {
      const [orig, alias] = part.split(/\s+as\s+/).map((x) => x && x.trim());
      if (orig && theirs.has(orig)) bind.set(alias || orig, theirs.get(orig));
    }
  }
  // Stage 3: translator calls under extra bound names (ts, rs, k …); default names keep the Stage 2 scan below.
  const extraNames = [...bind].filter(([name, prefix]) => prefix && (isNative || !DEFAULT_NAMES.has(name))).map(([name]) => name);
  if (extraNames.length) {
    const EXTRA = new RegExp(`(?<![\\w$.])(${extraNames.map((x) => x.replace(/[$]/g, '\\$')).join('|')})\\(\\s*('(?:\\\\.|[^'\\\\\\n])*'|"(?:\\\\.|[^"\\\\\\n])*"|\`(?:\\\\.|[^\`\\\\])*\`)`, 'g');
    for (const m of text.matchAll(EXTRA)) {
      const name = m[1];
      const prefix = bind.get(name);
      const lit = m[2];
      const line = text.slice(0, m.index).split('\n').length;
      if (lit.startsWith('`') && lit.includes('${')) {
        dynCalls += 1;
        const pattern = lit.slice(1, -1);
        const rx = new RegExp('^' + pattern.split(/\$\{[^}]*\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+') + '$');
        let hit = false;
        for (const n of tables.get(prefix) || new Set()) if (rx.test(n)) { hit = true; markUsed(prefix, n); }
        if (!dynamic.has(prefix)) dynamic.set(prefix, []);
        dynamic.get(prefix).push(rx);
        if (!hit) fail(`C dynamic key matches nothing: ${rel}:${line} ${name}(${lit})`);
        continue;
      }
      extraCalls += 1;
      const key = Function(`"use strict"; return (${lit});`)();
      if (tables.get(prefix)?.has(key)) { markUsed(prefix, key); continue; }
      if (expected.has(`${prefix}.${key}`)) continue;   // a code fallback (shell.mjs pageStrings('chat', {…}))
      fail(`C unresolved: ${rel}:${line} ${name}('${key}') (tables ${prefix})`);
    }
  }
  if (isNative) continue;   // native files: bound translators only (their t/c are chat-core's)
  for (const m of text.matchAll(CALL)) {
    const qual = m[1] || '';
    const name = m[2];
    if (['n', 's', 'T', 'tt', 'tab', 'text'].includes(name) && !bind.has(name) && !(rel === 'shell.mjs' && (name === 'n' || name === 's'))) continue;
    if (name === 'c' && rel.startsWith('pages/') && !bind.has('c') && !qual) {
      // pages usually bind c = ctx.common; unknown bindings are checked against common
    }
    const lit = m[3];
    const prefixes = resolvePrefixes(qual, name);
    if (!prefixes.length) continue;
    const line = text.slice(0, m.index).split('\n').length;
    if (lit.startsWith('`') && lit.includes('${')) {
      dynCalls += 1;
      const pattern = lit.slice(1, -1);
      const rx = new RegExp('^' + pattern.split(/\$\{[^}]*\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+') + '$');
      let hit = false;
      for (const prefix of prefixes) {
        const names = tables.get(prefix) || new Set();
        for (const n of names) if (rx.test(n)) { hit = true; markUsed(prefix, n); }
        if (!dynamic.has(prefix)) dynamic.set(prefix, []);
        dynamic.get(prefix).push(rx);
      }
      if (!hit) fail(`C dynamic key matches nothing: ${rel}:${line} ${qual}${name}(${lit})`);
      continue;
    }
    calls += 1;
    const key = Function(`"use strict"; return (${lit});`)();
    let found = null;
    for (const prefix of prefixes) if (tables.get(prefix)?.has(key)) { found = prefix; break; }
    if (found) { markUsed(found, key); continue; }
    // last resort: any table (a helper given another translator); report as a warning with where it resolved
    const anywhere = [...tables].filter(([, names]) => names.has(key)).map(([p]) => p);
    if (anywhere.length) { warn(`C ${rel}:${line} ${qual}${name}('${key}') not in ${prefixes.join('|')} but in ${anywhere.join('|')}`); anywhere.forEach((p) => markUsed(p, key)); }
    else fail(`C unresolved: ${rel}:${line} ${qual}${name}('${key}') (tables ${prefixes.join('|')})`);
  }
}

// ---------- D: obsolete keys ----------
const webRefs = new Set();
const walkAll = (dir) => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name);
  if (name === 'vendor' || name === 'locales') return [];
  return statSync(p).isDirectory() ? walkAll(p) : (/\.(mjs|js|html)$/.test(name) ? [p] : []);
});
for (const file of walkAll(WEB)) {
  for (const m of readFileSync(file, 'utf8').matchAll(/['"`](studio\.[A-Za-z0-9_.-]+)['"`]/g)) webRefs.add(m[1]);
}
for (const key of Object.keys(EN)) {
  if (!key.startsWith('studio.')) continue;
  if (expected.has(key)) continue;
  if (webRefs.has(key)) continue;
  fail(`D obsolete studio key in en.mjs (no source, no reference): ${key}`);
}
for (const gone of ['studio.common.openBotMode', 'studio.common.notBuiltAgentsMessage']) {
  if (Object.hasOwn(EN, gone)) fail(`D dropped placeholder key still in en.mjs: ${gone}`);
}
// unused module keys (warning)
const unused = [];
for (const src of sources) {
  const u = used.get(src.prefix) || new Set();
  const dyn = dynamic.get(src.prefix) || [];
  for (const name of Object.keys(src.table)) {
    if (u.has(name)) continue;
    if (dyn.some((rx) => rx.test(name))) continue;
    unused.push(`${src.prefix}.${name}`);
  }
}

// ---------- E: reverse lookup unchanged for pre-existing messages ----------
const { LEGACY_ENGLISH_MESSAGES } = await import(pathToFileURL(join(WEB, 'lib/i18n-legacy.mjs')).href);
const reverse = (messages) => {
  const map = new Map(Object.entries(messages).filter(([, v]) => typeof v === 'string').map(([k, v]) => [v, k]));
  for (const [key, message] of Object.entries(LEGACY_ENGLISH_MESSAGES)) {
    if (typeof message === 'string' && Object.hasOwn(messages, key) && !map.has(message)) map.set(message, key);
  }
  return map;
};
const before = reverse(Object.fromEntries(Object.entries(EN).filter(([k]) => !expected.has(k))));
const after = reverse(EN);
let eChanged = 0;
for (const [message, key] of before) {
  if (after.get(message) !== key) { eChanged += 1; fail(`E reverse lookup changed for ${JSON.stringify(message).slice(0, 80)}: ${key} → ${after.get(message)}`); }
}

// ---------- G (Stage 3): literal studio.core.* keys in Web code exist in lib/studio-core-strings.mjs ----------
const coreKeys = new Set([...expected.keys()].filter((k) => k.startsWith('studio.core.')));
let gRefs = 0;
for (const key of webRefs) {
  if (!key.startsWith('studio.core.')) continue;
  gRefs += 1;
  if (!coreKeys.has(key)) fail(`G studio.core key used in Web code but not in lib/studio-core-strings.mjs: ${key}`);
}

// ---------- H (Stage 3): the 13 pet-only keys are gone from every locale (product decision) ----------
const PET_KEYS = ['bot_mode.animate_avatars', 'bot_mode.pet_apply', 'bot_mode.pet_clear', 'bot_mode.pet_gallery_empty',
  'bot_mode.pet_gallery_failed', 'bot_mode.pet_grid_label', 'bot_mode.pet_loading_installed', 'bot_mode.pet_loading_rest',
  'bot_mode.pet_no_match', 'bot_mode.pet_none', 'bot_mode.pet_picker_moved', 'bot_mode.pet_search', 'bot_mode.pet_title'];
const localesDir = join(WEB, 'lib/locales');
let hFiles = 0;
for (const name of readdirSync(localesDir).filter((n) => n.endsWith('.mjs')).sort()) {
  hFiles += 1;
  const text = readFileSync(join(localesDir, name), 'utf8');
  for (const key of PET_KEYS) if (text.includes(JSON.stringify(key))) fail(`H pet-only key still in ${name}: ${key}`);
}

// ---------- report ----------
const studioKeys = Object.keys(EN).filter((k) => k.startsWith('studio.')).length;
console.log(`en.mjs: ${Object.keys(EN).length} keys (${studioKeys} studio.*); sources: ${sources.length} tables, ${fallbacks.length} code fallbacks`);
console.log(`A: ${aOk}/${expected.size} module/code keys present with the same text`);
console.log(`B: ${dupEn.length} duplicate keys in en.mjs`);
console.log(`C: ${calls} literal translator calls, ${dynCalls} template-literal calls scanned`);
console.log(`C (Stage 3): ${extraCalls} literal calls under bound names (ts, rs, k …) scanned`);
console.log(`D: unused module keys (warning only): ${unused.length}`);
console.log(`E: ${before.size} pre-existing reverse-lookup messages, ${eChanged} changed`);
console.log(`G: ${gRefs} literal studio.core.* references checked`);
console.log(`H: ${PET_KEYS.length} pet-only keys checked in ${hFiles} locale files`);
if (verbose) { for (const u of unused) console.log('  unused', u); }
for (const w of warnings) console.log('WARN', w);
for (const f of failures) console.log('FAIL', f);
console.log(failures.length ? `✗ ${failures.length} failure(s)` : '✓ strings check passed');
process.exit(failures.length ? 1 : 0);
