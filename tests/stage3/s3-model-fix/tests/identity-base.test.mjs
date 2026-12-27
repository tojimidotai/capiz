// s3-model-fix M1: lib/agent-identity-write.mjs's conflict check starts when the card was filled (DESIGN-3 §6.5 step 4,
// "It never overwrites silently"), not at save time. Fake Hermes with 1.0.7 semantics (HA/tui_gateway/methods_profiles.py:
// configure = per-key ui_meta CAS, whole-key replace, revisions reported; set_asset has no CAS; get_asset found/size).
// Run: node --test <dir>. Repro against another copy: IW_MODULE=/abs/path/agent-identity-write.mjs node --test <file>
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const MODULE = process.env.IW_MODULE ? pathToFileURL(process.env.IW_MODULE).href : new URL('../../../../Capiz/Web/lib/agent-identity-write.mjs', import.meta.url).href;
const wr = await import(MODULE);
const PNG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4]);
const PNG_URL = `data:image/png;base64,${PNG.toString('base64')}`;
const THEIRS = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 9, 9, 9, 9, 9, 9]);

class FakeHermes {
  constructor(row, asset = null) {
    this.row = structuredClone({ name: 'bumble', description: 'helper', ui_meta: {}, ui_meta_revisions: {}, ...row });
    this.asset = asset;
    this.calls = [];
    this.hooks = {};
  }
  sync() { this.row.has_avatar = Boolean(this.asset); }
  // Another Hermes app: a correct compare-and-set write of one ui_meta key, and a plain set_asset.
  otherConfigure(key, patch) { this.row.ui_meta[key] = { ...(this.row.ui_meta[key] || {}), ...patch }; this.row.ui_meta_revisions[key] = (this.row.ui_meta_revisions[key] || 0) + 1; }
  otherAsset(blob) { this.asset = blob; this.sync(); }
  async request(method, params) {
    this.calls.push(method + (params?.clear ? '(clear)' : ''));
    this.sync();
    if (method === 'profiles.list') return { profiles: [structuredClone(this.row)] };
    if (method === 'profiles.get_asset') return this.asset ? { found: true, mime: 'image/png', size: this.asset.length, data: `data:image/png;base64,${this.asset.toString('base64')}` } : { found: false };
    if (method === 'profiles.set_asset') {
      this.hooks.beforeSetAsset?.(this);
      this.asset = params.clear ? null : Buffer.from(params.data.split(',')[1], 'base64'); this.sync();
      return { ok: true, asset: 'avatar', size: this.asset ? this.asset.length : 0 };
    }
    if (method === 'profiles.configure') {
      const applied = {};
      if (params.ui_meta) {
        const revisions = this.row.ui_meta_revisions; const expected = params.ui_meta_expected_revisions || {}; const conflicts = {};
        for (const key of Object.keys(params.ui_meta)) if (expected[key] !== (revisions[key] || 0)) conflicts[key] = { expected: expected[key], actual: revisions[key] || 0 };
        if (Object.keys(conflicts).length) return { ok: false, applied: { ui_meta: false, ui_meta_conflicts: conflicts, ui_meta_revisions: Object.fromEntries(Object.keys(params.ui_meta).map((k) => [k, revisions[k] || 0])) } };
        for (const [key, value] of Object.entries(params.ui_meta)) { if (value === null) delete this.row.ui_meta[key]; else this.row.ui_meta[key] = structuredClone(value); revisions[key] = (revisions[key] || 0) + 1; }
        applied.ui_meta = true; applied.ui_meta_revisions = Object.fromEntries(Object.keys(params.ui_meta).map((k) => [k, revisions[k]]));
      }
      if (typeof params.description === 'string') { this.row.description = params.description.trim(); applied.description = true; }
      return { ok: true, applied };
    }
    throw new Error('unknown method');
  }
}

const bumbleRow = () => ({ ui_meta: { 'hermes-bots': { title: 'Bumble', imageKind: 'shape', relay: { keep: 1 } } }, ui_meta_revisions: { 'hermes-bots': 5 } });
// The card is filled from a list row and the asset cache (size), then the user edits for a while.
// (Repro on the pre-fix copy, which has no identityBaseOf and ignores `base`: the same shape built here.)
const baseOf = wr.identityBaseOf || ((row, { assetSize } = {}) => ({ revisions: { 'hermes-bots': row.ui_meta_revisions['hermes-bots'] || 0, 'hermes-studio': row.ui_meta_revisions['hermes-studio'] || 0 }, hasAvatar: row.has_avatar === true, ...(row.has_avatar && assetSize != null ? { assetSize } : {}) }));
const fillCard = (hermes) => { hermes.sync(); return baseOf(structuredClone(hermes.row), { assetSize: hermes.asset?.length }); };

test('M1 title: another app renames while the card is open → conflict before any write; Save mine uses conflict.base', async () => {
  const hermes = new FakeHermes(bumbleRow());
  const base = fillCard(hermes);
  hermes.otherConfigure('hermes-bots', { title: 'Jeeves' }); // revision 6, a correct CAS write
  const first = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { title: 'Alfred' }, base });
  assert.equal(first.ok, false);
  assert.equal(first.code, 'conflict');
  assert.deepEqual(first.conflict.keys, ['hermes-bots']);
  assert.deepEqual(hermes.calls, ['profiles.list'], 'nothing written');
  assert.equal(hermes.row.ui_meta['hermes-bots'].title, 'Jeeves', 'their title kept');
  assert.equal(first.conflict.base.revisions['hermes-bots'], 6);
  const mine = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { title: 'Alfred' }, base: first.conflict.base });
  assert.equal(mine.ok, true, JSON.stringify(mine.errors));
  assert.equal(hermes.row.ui_meta['hermes-bots'].title, 'Alfred');
  assert.deepEqual(mine.base.revisions, { 'hermes-bots': 7, 'hermes-studio': 0 }, 'the card\'s new starting point');
});

test('M1 picture (a2): another app sets a photo while the card is open; picking the face does not delete it', async () => {
  const hermes = new FakeHermes(bumbleRow());
  const base = fillCard(hermes);
  hermes.otherAsset(THEIRS); hermes.otherConfigure('hermes-bots', { imageKind: 'photo' });
  const result = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { picture: { kind: 'face' } }, base });
  assert.equal(result.code, 'conflict');
  assert.deepEqual(result.conflict.keys, ['hermes-bots', 'avatar']);
  assert.equal(hermes.calls.includes('profiles.set_asset(clear)'), false, 'no set_asset');
  assert.equal(hermes.calls.includes('profiles.configure'), false, 'no configure');
  assert.equal(hermes.asset, THEIRS, 'their photo kept');
  assert.equal(hermes.row.ui_meta['hermes-bots'].imageKind, 'photo');
  assert.deepEqual(result.saved, { picture: false, text: false });
  assert.deepEqual(result.conflict.base, { revisions: { 'hermes-bots': 6, 'hermes-studio': 0 }, hasAvatar: true, assetSize: THEIRS.length });
  const mine = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { picture: { kind: 'face' } }, base: result.conflict.base });
  assert.equal(mine.ok, true, JSON.stringify(mine.errors));
  assert.equal(hermes.asset, null, 'Save mine: the user chose to replace it');
  assert.deepEqual(mine.base, { revisions: { 'hermes-bots': 7, 'hermes-studio': 1 }, hasAvatar: false });
});

test('M1 picture: an asset-only change (no revision bump) is caught by has_avatar and by size', async () => {
  // set_asset alone, no ui_meta write: has_avatar flips
  const added = new FakeHermes(bumbleRow());
  const base1 = fillCard(added);
  added.otherAsset(THEIRS);
  const r1 = await wr.executeIdentitySave({ client: added, name: 'bumble', changes: { picture: { kind: 'picture', dataUrl: PNG_URL, bytes: PNG.length } }, base: base1 });
  assert.equal(r1.code, 'conflict');
  assert.deepEqual(r1.conflict.keys, ['avatar']);
  assert.equal(added.asset, THEIRS);
  // replaced by another picture: has_avatar unchanged, size differs (read with get_asset before writing)
  const replaced = new FakeHermes({ ...bumbleRow(), ui_meta: { 'hermes-bots': { title: 'Bumble', imageKind: 'photo' } } }, PNG);
  const base2 = fillCard(replaced);
  replaced.otherAsset(THEIRS);
  const r2 = await wr.executeIdentitySave({ client: replaced, name: 'bumble', changes: { picture: { kind: 'remove' } }, base: base2 });
  assert.equal(r2.code, 'conflict');
  assert.deepEqual(r2.conflict.keys, ['avatar']);
  assert.deepEqual(replaced.calls, ['profiles.list', 'profiles.get_asset']);
  assert.equal(replaced.asset, THEIRS);
  // nothing changed: the same base saves (get_asset, then set_asset)
  const same = new FakeHermes({ ...bumbleRow(), ui_meta: { 'hermes-bots': { title: 'Bumble', imageKind: 'photo' } } }, PNG);
  const r3 = await wr.executeIdentitySave({ client: same, name: 'bumble', changes: { picture: { kind: 'remove' } }, base: fillCard(same) });
  assert.equal(r3.ok, true, JSON.stringify(r3.errors));
  assert.deepEqual(same.calls, ['profiles.list', 'profiles.get_asset', 'profiles.set_asset(clear)', 'profiles.configure', 'profiles.list', 'profiles.get_asset']);
});

test('M1: a title or picture save without a valid base writes nothing; a description-only save needs none', async () => {
  for (const base of [undefined, null, {}, { revisions: { 'hermes-bots': 5 } }, { revisions: { 'hermes-bots': -1 }, hasAvatar: false }, { revisions: { 'hermes-bots': '5' }, hasAvatar: false }, { revisions: {}, hasAvatar: true, assetSize: 1.5 }]) {
    for (const changes of [{ title: 'X' }, { picture: { kind: 'face' } }]) {
      const hermes = new FakeHermes(bumbleRow());
      const result = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes, base });
      assert.equal(result.code, 'invalid', JSON.stringify({ base, changes }));
      assert.deepEqual(result.errors, [{ part: 'base', code: 'invalid' }]);
      assert.deepEqual(hermes.calls, ['profiles.list']);
    }
  }
  const hermes = new FakeHermes(bumbleRow());
  const desc = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { description: 'New text' } });
  assert.equal(desc.ok, true, JSON.stringify(desc.errors));
  assert.equal(hermes.row.description, 'New text');
});

test('M1: configure CAS uses the base revisions; result.base after a partial save avoids a false conflict with Capiz\'s own write', async () => {
  const hermes = new FakeHermes(bumbleRow());
  const base = fillCard(hermes);
  const big = `data:image/png;base64,${Buffer.concat([PNG, Buffer.alloc(16)]).toString('base64')}`;
  hermes.hooks.beforeSetAsset = () => { throw Object.assign(new Error('asset too large'), { code: 4069 }); };
  const partial = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { title: 'Alfred', picture: { kind: 'picture', dataUrl: big } }, base });
  assert.equal(partial.code, 'partial');
  assert.deepEqual(partial.saved, { picture: false, text: true });
  assert.deepEqual(partial.base, { revisions: { 'hermes-bots': 6, 'hermes-studio': 0 }, hasAvatar: false });
  delete hermes.hooks.beforeSetAsset;
  const second = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { picture: { kind: 'picture', dataUrl: PNG_URL, bytes: PNG.length } }, base: partial.base });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.deepEqual(second.base, { revisions: { 'hermes-bots': 7, 'hermes-studio': 1 }, hasAvatar: true, assetSize: PNG.length });
  assert.equal(hermes.row.ui_meta['hermes-bots'].title, 'Alfred');
  assert.deepEqual(hermes.row.ui_meta['hermes-bots'].relay, { keep: 1 }, 'other fields survive');
  const plan = wr.planIdentitySave(structuredClone(hermes.row), { title: 'Z' }, { baseRevisions: { 'hermes-bots': 3 } });
  assert.equal(plan.configure.ui_meta_expected_revisions['hermes-bots'], 3);
});

test('M1 accepted residual: an asset change in the milliseconds between the fresh read and set_asset (Hermes has no asset CAS)', async () => {
  // Hermes 1.0.7 offers no compare-and-set for assets. A change inside that window is still reported as a conflict by
  // configure's CAS when the other app also wrote hermes-bots; Save mine then passes pictureDone with conflict.base.
  const hermes = new FakeHermes(bumbleRow());
  const base = fillCard(hermes);
  hermes.hooks.beforeSetAsset = (h) => { delete h.hooks.beforeSetAsset; h.otherAsset(THEIRS); h.otherConfigure('hermes-bots', { imageKind: 'photo' }); };
  const changes = { picture: { kind: 'picture', dataUrl: PNG_URL, bytes: PNG.length } };
  const first = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes, base });
  assert.equal(first.code, 'conflict');
  assert.equal(first.saved.picture, true);
  assert.deepEqual(first.conflict.base, { revisions: { 'hermes-bots': 6, 'hermes-studio': 0 }, hasAvatar: true, assetSize: PNG.length });
  const mine = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes, base: first.conflict.base, pictureDone: true });
  assert.equal(mine.ok, true, JSON.stringify(mine.errors));
  assert.equal(hermes.calls.filter((c) => c === 'profiles.set_asset').length, 1);
  assert.equal(hermes.row.ui_meta['hermes-bots'].imageKind, 'photo');
});

test('M1 chain (found on the mock): after a title conflict + Save mine, an asset-only photo change is still caught', async () => {
  const hermes = new FakeHermes({ ...bumbleRow(), ui_meta: { 'hermes-bots': { title: 'Bumble', imageKind: 'photo' } } }, PNG);
  const card = fillCard(hermes);
  hermes.otherConfigure('hermes-bots', { title: 'Jeeves' });
  const first = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { title: 'Alfred' }, base: card });
  assert.equal(first.code, 'conflict');
  assert.deepEqual(first.conflict.base, { revisions: { 'hermes-bots': 6, 'hermes-studio': 0 }, hasAvatar: true, assetSize: PNG.length }, 'the card\'s avatar view is kept');
  const mine = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { title: 'Alfred' }, base: first.conflict.base });
  assert.equal(mine.ok, true);
  assert.equal(mine.base.assetSize, PNG.length);
  hermes.otherAsset(THEIRS); // set_asset alone: no revision moves
  const face = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { picture: { kind: 'face' } }, base: mine.base });
  assert.equal(face.code, 'conflict');
  assert.deepEqual(face.conflict.keys, ['avatar']);
  assert.equal(hermes.asset, THEIRS, 'their photo kept');
  // the card knew an avatar but not its size: fail closed once, then conflict.base carries the size
  const unsized = { ...mine.base, revisions: { ...mine.base.revisions } }; delete unsized.assetSize;
  const once = await wr.executeIdentitySave({ client: hermes, name: 'bumble', changes: { picture: { kind: 'face' } }, base: unsized });
  assert.deepEqual(once.conflict?.keys, ['avatar']);
  assert.equal(once.conflict.base.assetSize, THEIRS.length);
  assert.equal(hermes.asset, THEIRS);
});
