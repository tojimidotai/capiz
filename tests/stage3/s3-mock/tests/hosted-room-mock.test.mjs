// M1 s3-mock: Capiz's own hosted-room client (Web/lib/hosted-group-room.mjs, unchanged) against the mock's rooms
// module over a real /api/ws socket. Starts a throwaway mock (own home under data/mock/s3/s3-mock/n-<pid>/, speed 0.2,
// --stage2 rooms,agents), mints an interactive host ticket on its control socket, and drives probe → prepare → send
// → fail/retry → stop → history → the -32601 fallback. Removes its home afterwards.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { mkdirSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const MOCK = path.join(R, 'tools/mock-gateway/mock_gateway.py');
const ROOT = path.join(R, 'data/mock/s3/s3-mock', `n-${process.pid}`);
const HOME = path.join(ROOT, 'home');
const rooms = await import(path.join(R, 'Capiz/Web/lib/hosted-group-room.mjs'));

let proc;
let ws;
let nextId = 0;
const waiting = new Map();

function ctl(verb, params) {
  return new Promise((resolve, reject) => {
    const sock = createConnection(path.join(HOME, 'gateway.sock'));
    let buf = '';
    sock.on('connect', () => sock.write(`${JSON.stringify({ protocol: 1, id: 7, verb, ...(params ? { params } : {}) })}\n`));
    sock.on('data', (chunk) => {
      buf += chunk;
      if (buf.endsWith('\n')) { sock.end(); resolve(JSON.parse(buf)); }
    });
    sock.on('error', reject);
  });
}

async function admin(action) {
  const reply = await ctl('mock-admin', { action });
  assert.equal(reply.ok, true, `mock-admin ${action}: ${JSON.stringify(reply.error)}`);
  return reply.result;
}

const client = {
  request(method, params = {}) {
    nextId += 1;
    const id = nextId;
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
  },
};

before(async () => {
  mkdirSync(ROOT, { recursive: true });
  proc = spawn('python3', ['-I', '-B', MOCK, '--home', HOME, '--log', path.join(ROOT, 'mock.log'), '--speed', '0.2',
    '--quiet', '--stage2', 'rooms,agents'], { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('mock did not start')), 15_000);
    createInterface({ input: proc.stdout }).on('line', (line) => {
      if (line.startsWith('MOCK_API_ORIGIN=')) { clearTimeout(timer); resolve(line.split('=')[1].trim()); }
    });
    proc.on('exit', (code) => reject(new Error(`mock exited ${code}`)));
  });
  const ident = (await ctl('identify')).result;
  const ticket = (await ctl('session-ticket', { profile_id: ident.hermes_home, instance_id: ident.instance_id,
    purpose: 'interactive', scope: 'host' })).result.ticket;
  ws = new WebSocket(`${origin.replace('http', 'ws')}/api/ws`, ['hermes-gateway-v1', `hermes-gateway-ticket.${ticket}`]);
  await new Promise((resolve, reject) => {
    ws.onerror = () => reject(new Error('socket failed'));
    ws.onmessage = (msg) => {
      const frame = JSON.parse(msg.data);
      if (frame.method === 'event' && frame.params?.type === 'gateway.ready') resolve();
      const pending = frame.id !== undefined && !frame.method ? waiting.get(frame.id) : null;
      if (!pending) return;
      waiting.delete(frame.id);
      if (frame.error) {
        pending.reject(Object.assign(new Error(frame.error.message), { rpcCode: frame.error.code,
          rpcMessage: frame.error.message, data: frame.error.data }));
      } else pending.resolve(frame.result);
    };
  });
  await admin('rooms pace 0.5');
});

after(() => {
  try { ws?.close(); } catch { /* closed */ }
  if (proc && proc.exitCode === null) proc.kill('SIGTERM');
  rmSync(ROOT, { recursive: true, force: true });
});

function memoryBindings() {
  const store = {};
  return rooms.createHostedRoomBindings({
    storage: { async get(key) { return { [key]: store[key] }; }, async set(obj) { Object.assign(store, obj); } },
  });
}

const MEMBERS = [{ name: 'default', title: 'Desk' }, { name: 'bumble', title: 'Bumble' }];

test('probeHostedGroups reads the mock as a hosted-room gateway', async () => {
  const probe = await rooms.probeHostedGroups(client, '');
  assert.equal(probe.mode, 'hosted');
  assert.equal(probe.capabilities.driver, true);
});

test('prepare, send, fail, retry, stop and history through Capiz\'s runtime', async () => {
  const bindings = memoryBindings();
  const activity = [];
  const runtime = rooms.createHostedGroupRuntime({ client, bindings, pollMs: 50, onActivity: (a) => activity.push(a.kind) });
  const prepared = await runtime.prepare({ roomId: 'panel-1', groupName: 'Kitchen', members: MEMBERS });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const binding = await bindings.read('panel-1');
  assert.match(binding.roomId, /^[A-Za-z0-9]/);

  const first = await runtime.send({ roomId: 'panel-1', groupName: 'Kitchen', members: MEMBERS, text: 'Plan dinner?' });
  assert.equal(first.ok, true);
  assert.deepEqual(first.failures, []);
  assert.equal(first.messages.filter((m) => m.role === 'assistant').length, 2);
  assert.ok(activity.includes('working') && activity.includes('idle'), activity.join(','));

  await admin(`rooms fail ${binding.roomId} bumble`);
  const second = await runtime.send({ roomId: 'panel-1', groupName: 'Kitchen', members: MEMBERS, text: '@Bumble order the groceries' });
  assert.equal(second.failures.length, 1);
  assert.equal(second.failures[0].member, 'bumble');
  const retried = await runtime.retryMember({ roomId: 'panel-1', members: MEMBERS, member: 'bumble' });
  assert.equal(retried.ok, true, JSON.stringify(retried));
  assert.deepEqual(retried.failures, []);
  assert.equal(retried.messages.filter((m) => m.role === 'assistant').length, 1);

  await admin(`rooms answering ${binding.roomId}`);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 600);
  await assert.rejects(runtime.send({ roomId: 'panel-1', groupName: 'Kitchen', members: MEMBERS, text: 'Anything else?',
    signal: controller.signal }), (err) => err.name === 'AbortError');
  await admin(`rooms answering ${binding.roomId} off`);
  const log = await client.request('groups.log', { room_id: binding.roomId, limit: 500 });
  assert.ok(log.events.some((e) => e.kind === 'room.stop_requested'));

  const history = await runtime.readHistory({ roomId: 'panel-1', members: MEMBERS });
  assert.ok(history.messages.filter((m) => m.role === 'user').length >= 3);
  assert.ok(history.messages.some((m) => m.role === 'assistant' && m.roleLabel === 'Bumble'));
});

test('a roster change makes Capiz create a new hosted room (closed key set accepted)', async () => {
  const bindings = memoryBindings();
  const runtime = rooms.createHostedGroupRuntime({ client, bindings, pollMs: 50 });
  await runtime.prepare({ roomId: 'panel-2', groupName: 'Two', members: MEMBERS });
  const before = (await bindings.read('panel-2')).roomId;
  await runtime.prepare({ roomId: 'panel-2', groupName: 'Two', members: [...MEMBERS].reverse() });
  assert.notEqual((await bindings.read('panel-2')).roomId, before);
});

test('rooms none: the gateway predates hosted rooms (-32601) and Capiz falls back', async () => {
  await admin('rooms none');
  try {
    const probe = await rooms.probeHostedGroups(client, '');
    assert.equal(probe.mode, 'legacy');
  } finally {
    await admin('rooms none off');
  }
});
