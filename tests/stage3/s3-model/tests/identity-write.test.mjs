// F2 s3-model: lib/agent-identity-write.mjs against a fake Hermes that mirrors HA/tui_gateway/methods_profiles.py
// (configure: key-wise ui_meta merge, null deletes, per-key revision CAS, any mismatch rejects the whole write;
// set_asset: data URL or clear, > 2 MB → 4069, not PNG/JPEG/WebP → 4070; get_asset found/size).
// Run: node --test <dir>
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as wr from '../../../../Capiz/Web/lib/agent-identity-write.mjs';

const SIDEPANEL = new URL('../../../../Capiz/Web/sidepanel.js', import.meta.url);
const PNG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4]);
const PNG_URL = `data:image/png;base64,${PNG.toString('base64')}`;

class FakeHermes {
  constructor(rows) {
    this.rows = new Map(rows.map((row) => [row.name, structuredClone({ ui_meta: {}, ui_meta_revisions: {}, description: '', has_avatar: false, ...row })]));
    this.assets = new Map();
    this.calls = [];
    this.failures = {};
  }
  rpcError(code, message) { const error = new Error(message); error.code = code; return error; }
  async request(method, params) {
    this.calls.push([method, structuredClone(params)]);
    if (this.failures[method]) { const f = this.failures[method]; if (typeof f === 'function') return f(params); throw f; }
    const row = this.rows.get(params?.name);
    if (method === 'profiles.list') return { profiles: [...this.rows.values()].map((r) => structuredClone(r)) };
    if (!row) throw this.rpcError(4064, 'profile not found');
    if (method === 'profiles.set_asset') {
      if (params.clear) { this.assets.delete(row.name); row.has_avatar = false; return { ok: true, asset: 'avatar', size: 0, removed: 1 }; }
      const match = /^data:(image\/(?:png|jpeg|webp));base64,(.*)$/s.exec(params.data || '');
      const blob = Buffer.from(match ? match[2] : params.data, 'base64');
      if (blob.length > 2_000_000) throw this.rpcError(4069, `asset too large (${blob.length} bytes; max 2MB)`);
      if (!(blob[0] === 0x89 && blob[1] === 0x50) && !(blob[0] === 0xFF && blob[1] === 0xD8)) throw this.rpcError(4070, 'unsupported image format (PNG/JPEG/WebP only)');
      this.assets.set(row.name, blob); row.has_avatar = true;
      return { ok: true, asset: 'avatar', size: blob.length };
    }
    if (method === 'profiles.get_asset') {
      const blob = this.assets.get(row.name);
      return blob ? { found: true, mime: 'image/png', size: blob.length, data: `data:image/png;base64,${blob.toString('base64')}` } : { found: false };
    }
    if (method === 'profiles.configure') {
      const applied = {};
      if (params.ui_meta && typeof params.ui_meta === 'object') {
        applied.ui_meta = false;
        const expected = params.ui_meta_expected_revisions;
        const revisions = row.ui_meta_revisions;
        const conflicts = {};
        for (const key of Object.keys(params.ui_meta)) {
          if (!expected) break;
          const wanted = expected[key]; const actual = revisions[key] || 0;
          if (!Number.isInteger(wanted) || wanted < 0 || wanted !== actual) conflicts[key] = { expected: wanted, actual };
        }
        if (Object.keys(conflicts).length) { applied.ui_meta_conflicts = conflicts; applied.ui_meta_revisions = Object.fromEntries(Object.keys(params.ui_meta).map((k) => [k, revisions[k] || 0])); }
        else {
          for (const [key, value] of Object.entries(params.ui_meta)) { if (value === null) delete row.ui_meta[key]; else row.ui_meta[key] = structuredClone(value); revisions[key] = (revisions[key] || 0) + 1; }
          applied.ui_meta = true;
          applied.ui_meta_revisions = Object.fromEntries(Object.keys(params.ui_meta).map((k) => [k, revisions[k]]));
        }
      }
      if (typeof params.description === 'string') { row.description = params.description.trim(); applied.description = true; }
      return { ok: Object.values(applied).every((v) => v !== false), applied };
    }
    throw this.rpcError(-32601, 'unknown method');
  }
  methods() { return this.calls.map(([m]) => m); }
}

const otherAppMeta = () => ({ 'hermes-bots': { title: 'Old', imageKind: 'shape', shape: 'cloud', color: 'hsl(30 68% 58%)', pet: null, relay: { keep: true }, customField: 7 }, 'group-chat': { log: [1, 2] } });
const bumble = (extra = {}) => ({ name: 'bumble', description: 'helper', ui_meta: otherAppMeta(), ui_meta_revisions: { 'hermes-bots': 4 }, ...extra });
// The card's starting point (s3-model-fix M1): the row the card was filled from, plus the asset cache's size.
const cardBase = (hermes, name = 'bumble') => wr.identityBaseOf(structuredClone(hermes.rows.get(name)), { assetSize: hermes.assets.get(name)?.length });

test('face fields are pinned to chat-core writeBotProfileToServer (read from sidepanel.js)', () => {
  const source = readFileSync(SIDEPANEL, 'utf8');
  const start = source.indexOf('async function writeBotProfileToServer(');
  assert.ok(start > 0, 'writeBotProfileToServer exists');
  const body = source.slice(start, start + 6000);
  const face = /choice\?\.kind === 'clear' \|\| choice\?\.kind === 'blobatar' \? (\{[^}]*\}) : \{\}/.exec(body);
  const photo = /choice\?\.kind === 'image' \? (\{[^}]*\}) : \{\}/.exec(body);
  assert.ok(face && photo, 'the face and photo spreads are still there');
  const toObject = (literal) => Function(`"use strict"; return (${literal});`)();
  assert.deepEqual(toObject(face[1]), { ...wr.FACE_FIELDS });
  assert.deepEqual(toObject(photo[1]), { ...wr.PHOTO_FIELDS });
  const line = source.slice(0, start + face.index).split('\n').length;
  assert.ok(line > 19000, `cited line ${line}`);
});

test('write order: read → set_asset → configure (CAS) → verify list → get_asset; read fields survive', async () => {
  const hermes = new FakeHermes([bumble()]);
  const result = await wr.executeIdentitySave({ client: hermes, name: 'bumble', base: cardBase(hermes), changes: { title: 'Bumble', picture: { kind: 'monogram', dataUrl: PNG_URL, bytes: PNG.length, hue: 'teal', mark: 'leaf', initials: 'Bu' } } });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(hermes.methods(), ['profiles.list', 'profiles.set_asset', 'profiles.configure', 'profiles.list', 'profiles.get_asset']);
  const configure = hermes.calls[2][1];
  assert.deepEqual(configure.ui_meta_expected_revisions, { 'hermes-bots': 4, 'hermes-studio': 0 });
  assert.equal('description' in configure, false, 'description not edited → not sent');
  const bots = hermes.rows.get('bumble').ui_meta['hermes-bots'];
  assert.deepEqual(bots, { title: 'Bumble', imageKind: 'photo', shape: 'cloud', color: 'hsl(30 68% 58%)', pet: null, relay: { keep: true }, customField: 7 });
  assert.deepEqual(hermes.rows.get('bumble').ui_meta['group-chat'], { log: [1, 2] }, 'other keys untouched');
  assert.deepEqual(hermes.rows.get('bumble').ui_meta['hermes-studio'], { v: 1, picture: { kind: 'monogram', hue: 'teal', mark: 'leaf', initials: 'Bu', bytes: PNG.length } });
  assert.equal(result.saved.picture && result.saved.text, true);
});

test('Hermes face: clear asset, chat-core face fields, legacy shape cleared (the user picked something new), recipe removed', async () => {
  const hermes = new FakeHermes([bumble({ ui_meta: { ...otherAppMeta(), 'hermes-studio': { v: 1, picture: { kind: 'picture', bytes: 9 } } }, ui_meta_revisions: { 'hermes-bots': 4, 'hermes-studio': 2 }, has_avatar: true })]);
  hermes.assets.set('bumble', PNG);
  const result = await wr.executeIdentitySave({ client: hermes, name: 'bumble', base: cardBase(hermes), changes: { picture: { kind: 'face' } } });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(hermes.methods().slice(0, 3), ['profiles.list', 'profiles.get_asset', 'profiles.set_asset'], 'an existing avatar is compared with the card\'s before the clear');
  assert.deepEqual(hermes.calls[2][1], { name: 'bumble', asset: 'avatar', clear: true });
  const bots = hermes.rows.get('bumble').ui_meta['hermes-bots'];
  assert.equal(bots.imageKind, 'shape');
  assert.equal(bots.pet, null);
  assert.equal(bots.shape, null);
  assert.equal(bots.color, null);
  assert.equal(bots.title, 'Old', 'title not touched');
  assert.equal(hermes.rows.get('bumble').ui_meta['hermes-studio'], undefined);
  const plain = wr.planIdentitySave({ name: 'x', ui_meta: { 'hermes-bots': { title: 'X' } } }, { picture: { kind: 'remove' } });
  assert.deepEqual(plain.configure.ui_meta['hermes-bots'], { title: 'X', ...wr.FACE_FIELDS }, 'exactly chat-core fields without a legacy shape');
});

test('only what changed is sent: description alone sends no ui_meta; title alone no hermes-studio key', () => {
  const row = bumble();
  assert.deepEqual(wr.planIdentitySave(row, { description: '  New text  ' }).configure, { name: 'bumble', description: 'New text' });
  const title = wr.planIdentitySave(row, { title: 'Bu\u202Emble\u200B' }).configure;
  assert.deepEqual(Object.keys(title.ui_meta), ['hermes-bots']);
  assert.equal(title.ui_meta['hermes-bots'].title, 'Bumble', 'cleaned');
  assert.equal(wr.planIdentitySave(row, { title: '' }).configure.ui_meta['hermes-bots'].title, null, 'empty title removes it');
  assert.deepEqual(wr.planIdentitySave(row, {}), { name: 'bumble', setAsset: null, configure: null, expect: {} });
  assert.equal(wr.planIdentitySave(row, { picture: { kind: 'monogram', dataUrl: PNG_URL } }, { studioKey: false }).configure.ui_meta['hermes-studio'], undefined, 'Q4 = no');
  assert.equal(wr.planIdentitySave(row, { picture: { kind: 'picture', dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' } }).invalid, 'picture');
  assert.equal(wr.planIdentitySave(row, { picture: { kind: 'pet' } }).invalid, 'picture');
  const recipe = wr.planIdentitySave(row, { picture: { kind: 'monogram', dataUrl: PNG_URL, hue: 'evil', mark: '<x>', initials: '\u202EAb\u{E0041}cd' } }).configure.ui_meta['hermes-studio'];
  assert.deepEqual(recipe, { v: 1, picture: { kind: 'monogram', initials: 'Ab' } }, 'recipe values from allowlists only');
  const proto = wr.planIdentitySave({ name: 'p', ui_meta: { 'hermes-bots': JSON.parse('{"__proto__":{"x":1},"title":"P","keep":1}') } }, { title: 'Q' }).configure.ui_meta['hermes-bots'];
  assert.deepEqual(Object.keys(proto), ['title', 'keep']);
});

test('conflict: nothing more is written; Save mine re-reads revisions and writes once', async () => {
  const hermes = new FakeHermes([bumble()]);
  const realList = hermes.request.bind(hermes);
  let bumped = false;
  hermes.request = async (method, params) => {
    const answer = await realList(method, params);
    if (method === 'profiles.list' && !bumped) { bumped = true; const row = hermes.rows.get('bumble'); row.ui_meta['hermes-bots'] = { ...row.ui_meta['hermes-bots'], title: 'Theirs' }; row.ui_meta_revisions['hermes-bots'] = 5; }
    return answer;
  };
  const first = await wr.executeIdentitySave({ client: hermes, name: 'bumble', base: cardBase(hermes), changes: { title: 'Mine' } });
  assert.equal(first.ok, false);
  assert.equal(first.code, 'conflict');
  assert.deepEqual(first.conflict.keys, ['hermes-bots']);
  assert.deepEqual(hermes.methods(), ['profiles.list', 'profiles.configure'], 'no second write, no verify');
  assert.equal(hermes.rows.get('bumble').ui_meta['hermes-bots'].title, 'Theirs', 'never a silent overwrite');
  const mine = await wr.executeIdentitySave({ client: hermes, name: 'bumble', base: first.conflict.base, changes: { title: 'Mine' } });
  assert.equal(mine.ok, true);
  assert.equal(hermes.rows.get('bumble').ui_meta['hermes-bots'].title, 'Mine');
  assert.equal(hermes.calls.filter(([m]) => m === 'profiles.configure').at(-1)[1].ui_meta_expected_revisions['hermes-bots'], 5);
});

test('conflict after the picture was written: Save mine with pictureDone skips set_asset and writes the metadata', async () => {
  const hermes = new FakeHermes([bumble()]);
  hermes.failures['profiles.configure'] = () => { delete hermes.failures['profiles.configure']; hermes.rows.get('bumble').ui_meta_revisions['hermes-bots'] = 6; return { ok: false, applied: { ui_meta: false, ui_meta_conflicts: { 'hermes-bots': { expected: 4, actual: 6 } }, ui_meta_revisions: { 'hermes-bots': 6 } } }; };
  const changes = { picture: { kind: 'picture', dataUrl: PNG_URL, bytes: PNG.length } };
  const first = await wr.executeIdentitySave({ client: hermes, name: 'bumble', base: cardBase(hermes), changes });
  assert.equal(first.code, 'conflict');
  assert.equal(first.saved.picture, true);
  const again = await wr.executeIdentitySave({ client: hermes, name: 'bumble', base: first.conflict.base, changes, pictureDone: true });
  assert.equal(again.ok, true, JSON.stringify(again.errors));
  assert.equal(hermes.methods().filter((m) => m === 'profiles.set_asset').length, 1);
  assert.equal(hermes.rows.get('bumble').ui_meta['hermes-bots'].imageKind, 'photo');
});

test('4069 / 4070 mapping; partial save keeps the text and leaves imageKind alone', async () => {
  assert.equal(wr.mapSetAssetError({ code: 4069 }), 'picture_too_large');
  assert.equal(wr.mapSetAssetError({ code: 4070 }), 'picture_format');
  assert.equal(wr.mapSetAssetError({ rpcCode: '4069' }), 'picture_too_large');
  assert.equal(wr.mapSetAssetError({ kind: 'readonly', code: 4001 }), 'read_only');
  assert.equal(wr.mapSetAssetError(new Error('x')), 'picture_failed');
  const big = `data:image/png;base64,${Buffer.concat([PNG, Buffer.alloc(2_000_100)]).toString('base64')}`;
  for (const [dataUrl, code] of [[big, 'picture_too_large'], [`data:image/webp;base64,${Buffer.from('RIFFxxxxWEBPVP8 ').toString('base64')}`, 'picture_format']]) {
    const hermes = new FakeHermes([bumble()]);
    const result = await wr.executeIdentitySave({ client: hermes, name: 'bumble', base: cardBase(hermes), changes: { title: 'Bumble', description: 'New', picture: { kind: 'picture', dataUrl } } });
    assert.equal(result.code, 'partial');
    assert.deepEqual(result.errors, [{ part: 'picture', code }]);
    assert.deepEqual(result.saved, { picture: false, text: true });
    const row = hermes.rows.get('bumble');
    assert.equal(row.ui_meta['hermes-bots'].title, 'Bumble');
    assert.equal(row.ui_meta['hermes-bots'].imageKind, 'shape', 'imageKind never names an asset that does not exist');
    assert.equal(row.ui_meta['hermes-studio'], undefined);
    assert.equal(row.description, 'New');
  }
});

test('agent gone, read-only, invalid input, description refused, verification mismatch', async () => {
  const hermes = new FakeHermes([bumble()]);
  assert.equal((await wr.executeIdentitySave({ client: hermes, name: 'ghost', changes: { title: 'x' } })).code, 'agent_gone');
  const before = hermes.calls.length;
  assert.equal((await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { title: 'x' }, readOnly: true })).code, 'read_only');
  assert.equal(hermes.calls.length, before, 'read-only: no call at all');
  assert.equal((await wr.executeIdentitySave({ client: null, name: 'bumble' })).code, 'invalid');
  const guarded = new FakeHermes([bumble()]);
  guarded.failures['profiles.configure'] = Object.assign(new Error('Read-only live test'), { kind: 'readonly', code: 4001, reason: 'studio_readonly' });
  const ro = await wr.executeIdentitySave({ client: guarded, name: 'bumble', base: cardBase(guarded), changes: { title: 'x' } });
  assert.equal(ro.code, 'read_only');
  const refusing = new FakeHermes([bumble()]);
  refusing.failures['profiles.configure'] = () => ({ ok: false, applied: { description: false } });
  const desc = await wr.executeIdentitySave({ client: refusing, name: 'bumble', changes: { description: 'x' } });
  assert.equal(desc.code, 'failed');
  assert.deepEqual(desc.errors[0], { part: 'description', code: 'description_refused' });
  const lying = new FakeHermes([bumble()]);
  lying.failures['profiles.configure'] = () => ({ ok: true, applied: { ui_meta: true } });
  const unverified = await wr.executeIdentitySave({ client: lying, name: 'bumble', base: cardBase(lying), changes: { title: 'Mine' } });
  assert.equal(unverified.code, 'unverified');
  assert.deepEqual(unverified.errors, [{ part: 'verify', code: 'title_mismatch' }]);
});

test('validateAgentName and create params (no_alias always true)', () => {
  assert.deepEqual(wr.validateAgentName('juniper', ['bumble']), { ok: true, code: '' });
  assert.deepEqual(wr.validateAgentName('', []), { ok: false, code: 'empty' });
  assert.deepEqual(wr.validateAgentName('Juniper', []), { ok: false, code: 'uppercase', suggestion: 'juniper' });
  assert.deepEqual(wr.validateAgentName('ju niper', []), { ok: false, code: 'pattern' });
  assert.deepEqual(wr.validateAgentName('-x', []), { ok: false, code: 'pattern' });
  assert.deepEqual(wr.validateAgentName('a'.repeat(65), []), { ok: false, code: 'too_long' });
  for (const name of ['hermes', 'default', 'test', 'tmp', 'root', 'sudo']) assert.equal(wr.validateAgentName(name, []).code, 'reserved');
  assert.deepEqual(wr.validateAgentName('bumble', [{ name: 'bumble' }]), { ok: false, code: 'exists' });
  assert.deepEqual(wr.validateAgentName('bumble', ['Bumble']), { ok: false, code: 'exists' });
  assert.deepEqual(wr.createAgentParams({ name: ' juniper ', description: ' Research ', cloneFrom: 'bumble', noSkills: true }), { name: 'juniper', no_alias: true, description: 'Research', clone_from: 'bumble', no_skills: true });
  assert.deepEqual(wr.createAgentParams({ name: 'j', cloneFrom: '../x' }), { name: 'j', no_alias: true });
});
