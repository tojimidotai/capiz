// The real page in the real WebKit, for the tests: opens a scene of the demo with shot.sh and runs a script in it.
import { execFile, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const shot = fileURLToPath(new URL('./demo/shot.sh', import.meta.url));
const run = (args, timeout) => new Promise((resolve) => { execFile('/bin/zsh', [shot, ...args], { timeout, maxBuffer: 1 << 26 }, (error, out, err) => resolve({ error, out, err })); });

/** Why the tests with a page can't run here, or false. */
export const skip = process.platform !== 'darwin' ? 'the real page needs a Mac (WebKit)'
  : spawnSync('/usr/bin/xcrun', ['--find', 'swiftc'], { stdio: 'ignore' }).status !== 0 ? 'the real page needs swiftc, which is not on this Mac' : false;
/** Compiles the tool once, so that no test has to wait for it. */
export const build = () => (skip ? null : run(['-', '720', '640', 'start,bare'], 115000));

/** Runs `script` in the scene: { result: what it returns, noise: every line that the console, the policy or a missing file made }. */
export async function play(scene, script, { width = 992, height = 768 } = {}) {
  const { out, err, error } = await run(['-', String(width), String(height), scene, `const wait = (ms) => new Promise((done) => setTimeout(done, ms));\nreturn 'RESULT' + JSON.stringify(await (async () => { ${script} })() ?? null);`], 60000);
  const at = out.indexOf('RESULT');
  if (at < 0) throw new Error(`${scene}: ${out || err || error}`);
  return { result: JSON.parse(out.slice(at + 6)), noise: out.slice(0, at).trim() };
}
