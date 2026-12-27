// sec-fix2 (rck-7): the Hermes CLI launcher's own `dirname` / `readlink` calls no longer resolve through PATH. Runs the
// exact prelude from GatewayService.swift against a stand-in launcher (same shape as agent-payload/bin/hermes) with a
// planted dirname/readlink first on PATH, in this test's own scratch folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync, chmodSync, symlinkSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const SRC = decodeURIComponent(new URL('../../../../Capiz/Sources/App/GatewayService.swift', import.meta.url).pathname);
const SCRATCH = decodeURIComponent(new URL('../../../../.cache/tmp/.cli-scratch', import.meta.url).pathname);
const swift = readFileSync(SRC, 'utf8');
const m = /static let cliLauncherPrelude = "((?:\\.|[^"\\])*)"/.exec(swift);
const prelude = m ? JSON.parse(`"${m[1]}"`) : '';

function setup() {
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(join(SCRATCH, 'plant'), { recursive: true });
  mkdirSync(join(SCRATCH, 'pkg/bin'), { recursive: true });
  for (const tool of ['dirname', 'readlink']) {
    const file = join(SCRATCH, 'plant', tool);
    writeFileSync(file, `#!/bin/sh\ntouch "${SCRATCH}/planted-${tool}"\n/usr/bin/${tool} "$@"\n`);
    chmodSync(file, 0o755);
  }
  const cli = join(SCRATCH, 'pkg/bin/hermes');
  writeFileSync(cli, [
    '#!/usr/bin/env bash', 'set -eu', 'self="$0"', 'while [ -L "$self" ]; do', '    target="$(readlink "$self")"',
    '    case "$target" in', '        /*) self="$target" ;;', '        *) self="$(dirname "$self")/$target" ;;', '    esac', 'done',
    'root="$(cd "$(dirname "$self")/.." && pwd)"', 'printf \'root=%s n=%s first=%s second=%s\\n\' "$root" "$#" "${1-}" "${2-}"',
    'exec /bin/echo "exec-ok"', '',
  ].join('\n'));
  chmodSync(cli, 0o755);
  symlinkSync('pkg/bin/hermes', join(SCRATCH, 'hermes-link'));
  return join(SCRATCH, 'hermes-link');
}
const env = { PATH: `${SCRATCH}/plant:/usr/bin:/bin`, HOME: process.env.HOME || '/tmp' };

test('the prelude pins dirname/readlink and keeps $0, the arguments and exec', () => {
  assert.ok(prelude.includes('/usr/bin/dirname') && prelude.includes('/usr/bin/readlink') && !prelude.includes('export'));
  const cli = setup();
  const run = spawnSync('/bin/bash', ['-c', prelude, cli, 'gateway', 'two words'], { env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /root=.*\/\.cli-scratch\/pkg n=2 first=gateway second=two words/);
  assert.match(run.stdout, /exec-ok/);
  assert.ok(!existsSync(join(SCRATCH, 'planted-dirname')) && !existsSync(join(SCRATCH, 'planted-readlink')), 'planted tools not run');
  rmSync(SCRATCH, { recursive: true, force: true });
});

test('control: plain /bin/bash <cli> runs the planted tools (what rck-7 reported)', () => {
  const cli = setup();
  const run = spawnSync('/bin/bash', [cli, 'gateway'], { env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(existsSync(join(SCRATCH, 'planted-dirname')) && existsSync(join(SCRATCH, 'planted-readlink')));
  rmSync(SCRATCH, { recursive: true, force: true });
});
