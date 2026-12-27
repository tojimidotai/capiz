// F2 s3-model static rows: no DOM access at import time (each module is imported in a fresh node process whose
// `document`, `window`, storage, `location`, canvas and image globals throw on any access; the native bridge's
// feature detect `globalThis.HSNative`, read by lib/studio-native.mjs through lib/common.mjs, is not DOM); no markup sinks (S8) and no
// hand-written invisible-character classes (THREAT-MODEL §7 rule 10) in F2's files; images only data:/blob:.
// Run: node --test <dir>
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEB = fileURLToPath(new URL('../../../../Capiz/Web/', import.meta.url));
export const F2_FILES = [
  'studio/team/identity.mjs', 'studio/team/picture.mjs', 'lib/agent-identity-write.mjs', 'lib/team-model.mjs',
  'lib/composer-capsule.mjs', 'lib/room-recipients.mjs', 'lib/notify-text.mjs',
];

const TRAP = `
for (const name of ['document', 'window', 'localStorage', 'sessionStorage', 'location', 'requestAnimationFrame', 'Image', 'OffscreenCanvas', 'createImageBitmap']) {
  Object.defineProperty(globalThis, name, { configurable: true, get() { throw new Error('DOM access at import: ' + name); } });
}
const mod = await import(process.argv[1]);
process.stdout.write(String(Object.keys(mod).length));
`;

for (const file of F2_FILES) {
  test(`no DOM access at import: ${file}`, () => {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', TRAP, `${WEB}${file}`], { encoding: 'utf8', timeout: 20_000 });
    assert.ok(Number(out) > 0, 'module exports something');
  });
}

const strip = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');

test('S8 for F2 files: no innerHTML / outerHTML / insertAdjacentHTML / document.write / eval / new Function', () => {
  for (const file of F2_FILES) {
    const code = strip(readFileSync(`${WEB}${file}`, 'utf8'));
    assert.doesNotMatch(code, /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b|\beval\s*\(|new\s+Function\s*\(/, file);
  }
});

test('rule 10: no hand-written invisible-character class; text cleaning builds on stripInvisibles', () => {
  const invisible = /\[[^\]\n]*\\u(?:\{?E00|200[B-F]|202[A-E]|206[0-9]|FEFF|061C|00AD|180E)[^\]\n]*\]/i;
  for (const file of F2_FILES) {
    const code = strip(readFileSync(`${WEB}${file}`, 'utf8'));
    assert.doesNotMatch(code, invisible, file);
  }
  for (const file of ['lib/team-model.mjs', 'studio/team/identity.mjs', 'lib/notify-text.mjs']) {
    assert.match(readFileSync(`${WEB}${file}`, 'utf8'), /import \{[^}]*stripInvisibles[^}]*\} from '[./]+(?:lib\/)?text-safety\.mjs'/, file);
  }
});

test('no remote image sources, no new hosts, no oklch(from / color(from', () => {
  for (const file of F2_FILES) {
    const code = strip(readFileSync(`${WEB}${file}`, 'utf8'));
    assert.doesNotMatch(code, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(/, `${file}: no network`);
    assert.doesNotMatch(code, /(?:oklch|color)\(from/, file);
    assert.doesNotMatch(code, /['"`]https?:\/\/(?!www\.w3\.org\/2000\/svg)/, `${file}: no hard-coded remote URL`);
  }
});

test('imports stay inside the allowed folders (team: studio/*.mjs, lib/*.mjs, team/*; lib: lib/ only)', () => {
  for (const file of F2_FILES) {
    const code = readFileSync(`${WEB}${file}`, 'utf8');
    for (const [, spec] of code.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)) {
      const resolved = fileURLToPath(new URL(spec, pathToFileURL(`${WEB}${file}`))).slice(WEB.length);
      if (file.startsWith('lib/')) assert.match(resolved, /^lib\/[^/]+\.mjs$/, `${file} → ${resolved}`);
      else assert.match(resolved, /^(?:studio\/[^/]+\.mjs|studio\/team\/[^/]+\.mjs|lib\/[^/]+\.mjs|lib\/vendor\/blobatar-2\.0\.0\.js)$/, `${file} → ${resolved}`);
    }
  }
});
