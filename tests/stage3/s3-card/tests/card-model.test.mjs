// s3-card (T2): the agent card's pure parts (DESIGN-3 §6): the form model (validation, dirty, the save plan per change
// set, create), the picture state and previews, conflict and partial-save rendering, What it uses, and the full save
// against a fake Hermes client (through lib/agent-identity-write.mjs). Run: node --test tests/stage3/s3-card/tests/
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const card = await import(new URL('studio/team/agent-card.mjs', WEB).href);
const identity = await import(new URL('studio/team/identity.mjs', WEB).href);
const write = await import(new URL('lib/agent-identity-write.mjs', WEB).href);
const STRINGS = (await import(new URL('studio/team/strings-card.mjs', WEB).href)).default;

const tr = (key, params = {}) => String(STRINGS[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? ''));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function row(extra = {}) {
  return {
    name: 'bumble',
    display_name: 'bumble',
    description: 'Household helper',
    has_avatar: false,
    ui_meta: { 'hermes-bots': { title: 'Bumble', other: 'keep' } },
    ui_meta_revisions: { 'hermes-bots': 3 },
    ...extra,
  };
}

test('flag: a stored boolean wins; otherwise on', () => {
  assert.equal(card.cardFlagOn({ stored: undefined, dev: true }), true);
  assert.equal(card.cardFlagOn({ stored: undefined, dev: false }), true);
  assert.equal(card.cardFlagOn({ stored: false, dev: true }), false);
  assert.equal(card.cardFlagOn({ stored: true, dev: false }), true);
  assert.equal(card.cardFlagOn({ stored: 'yes' }), true, 'junk is not a boolean: the default');
});

test('opening picture: face, Capiz monogram, mismatched bytes / foreign asset / legacy shape / pet → set elsewhere', () => {
  const read = (extra, asset) => card.initialPicture(identity.readIdentity(row(extra)), { asset });
  assert.equal(read({}).choice, 'face');
  const recipe = { 'hermes-bots': { title: 'Bumble', imageKind: 'photo' }, 'hermes-studio': { v: 1, picture: { kind: 'monogram', hue: 'teal', mark: 'leaf', bytes: 1234 } } };
  const mono = read({ has_avatar: true, ui_meta: recipe }, { found: true, size: 1234 });
  assert.equal(mono.choice, 'monogram');
  assert.equal(mono.mark, 'leaf');
  assert.equal(mono.hue, identity.autoHue('bumble').id === 'teal' ? 'auto' : 'teal');
  assert.equal(read({ has_avatar: true, ui_meta: recipe }, null).choice, 'monogram', 'while the asset loads the recipe is trusted');
  assert.deepEqual([read({ has_avatar: true, ui_meta: recipe }, { found: true, size: 999 }).choice, read({ has_avatar: true, ui_meta: recipe }, { found: true, size: 999 }).reason], ['elsewhere', 'asset']);
  assert.equal(read({ has_avatar: true }, { found: true, size: 50 }).reason, 'asset', 'an asset without Capiz\'s recipe was set elsewhere');
  const picture = read({ has_avatar: true, ui_meta: { 'hermes-studio': { v: 1, picture: { kind: 'picture', bytes: 50 } } } }, { found: true, size: 50, src: PNG });
  assert.deepEqual([picture.choice, picture.image.existing, picture.image.src], ['picture', true, PNG]);
  assert.equal(read({ ui_meta: { 'hermes-bots': { imageKind: 'shape', shape: 'cloud', color: '#336699' } } }).reason, 'shape');
  assert.equal(read({ ui_meta: { 'hermes-bots': { pet: 'paper-fox' } } }).reason, 'pet');
  assert.equal(read({ has_avatar: false, ui_meta: recipe }).choice, 'face', 'a recipe without an asset is stale');
});

test('form (customise): unchanged is clean; each change set gives exactly its writes', () => {
  const form = card.createCardForm({ row: row() });
  assert.equal(form.isDirty(), false);
  assert.deepEqual(form.changes(), {});
  assert.equal(form.current.title, 'Bumble');
  form.set('title', '  Jeeves  ');
  assert.equal(form.isDirty(), true);
  assert.deepEqual(form.changes(), { title: 'Jeeves' });
  form.set('title', 'Bumble');
  assert.equal(form.isDirty(), false, 'typing the old name back is clean again');
  form.set('description', 'Bins, groceries and the boiler');
  assert.deepEqual(form.changes(), { description: 'Bins, groceries and the boiler' });
  form.set('description', 'Household helper  ');
  assert.deepEqual(form.changes(), {}, 'whitespace alone is no change');
  form.setPicture({ choice: 'monogram', mark: 'leaf' });
  assert.deepEqual(form.changes(), { picture: { kind: 'monogram', hue: identity.autoHue('bumble').id, mark: 'leaf' } });
  form.setPicture({ mark: 'initials', initials: 'jv' });
  assert.deepEqual(form.changes().picture, { kind: 'monogram', hue: identity.autoHue('bumble').id, initials: 'jv' });
  form.setPicture({ initials: '' });
  assert.equal(form.changes().picture.initials, 'Bu', 'empty initials fall back to the shown name');
  form.setPicture({ choice: 'face' });
  assert.deepEqual(form.changes(), {}, 'back to the face it had: no change');
});

test('form: Auto and the same explicit hue are one picture; junk hue/mark/initials are cleaned', () => {
  const recipe = { 'hermes-studio': { v: 1, picture: { kind: 'monogram', mark: 'moon', bytes: 10 } } };
  const form = card.createCardForm({ row: row({ has_avatar: true, ui_meta: recipe }), asset: { found: true, size: 10 } });
  assert.equal(form.current.picture.choice, 'monogram');
  form.setPicture({ hue: identity.autoHue('bumble').id });
  assert.equal(form.isDirty(), false);
  form.setPicture({ hue: '__proto__', mark: 'skull', initials: 'A\u202EB\u200BCD' });
  assert.equal(form.current.picture.hue, 'auto');
  assert.equal(form.current.picture.mark, 'initials');
  assert.equal(form.current.picture.initials, 'AB', 'bidi and zero-width removed, two graphemes');
});

test('form: picture, crop and the Hermes face over another app\'s picture', () => {
  const foreign = card.createCardForm({ row: row({ has_avatar: true }), asset: { found: true, size: 77 } });
  assert.equal(foreign.current.picture.choice, 'elsewhere');
  foreign.set('title', 'Jeeves');
  assert.deepEqual(foreign.changes(), { title: 'Jeeves' }, 'a title change never touches the picture another app set');
  foreign.set('title', 'Bumble');
  foreign.setPicture({ choice: 'face' });
  assert.deepEqual(foreign.changes(), { picture: { kind: 'face' } }, 'picking the face clears their asset on purpose');
  const hostile = card.createCardForm({ row: row({ ui_meta: { 'hermes-bots': { title: '<img src=x onerror=alert(1)>\u202Egnp' }, 'hermes-studio': { v: 1, picture: { kind: 'monogram', hue: '__proto__', mark: '<script>', initials: '<b>XYZ' } } }, has_avatar: true }), asset: { found: true, size: 5 } });
  assert.equal(hostile.current.title.includes('\u202E'), false, 'direction controls removed from another app\'s title');
  assert.equal(hostile.current.picture.hue, 'auto');
  assert.equal(hostile.current.picture.mark, 'initials');
  assert.equal(hostile.current.picture.initials, '<b', 'initials are two graphemes of text (drawn with textContent / canvas text)');

  const form = card.createCardForm({ row: row() });
  const image = { token: 'p1', bytes: new Uint8Array([1, 2, 3]), width: 800, height: 600 };
  form.setPicture({ choice: 'picture', image });
  assert.equal(form.changes().picture.kind, 'picture');
  assert.deepEqual(form.changes().picture.crop, { zoom: 1, panX: 0, panY: 0 });
  const before = card.pictureSignature(form.current.picture, 'bumble');
  form.setPicture({ crop: { zoom: 2, panX: 0.5, panY: -3 } });
  assert.notEqual(card.pictureSignature(form.current.picture, 'bumble'), before, 'moving the crop is a change');
  assert.deepEqual(form.current.picture.crop, { zoom: 2, panX: 0.5, panY: -1 }, 'pan clamped');
  form.setPicture({ choice: 'face' });
  assert.equal(form.current.picture.image, null, 'leaving the picture drops the bytes');
});

test('form: noteAsset updates an untouched opening choice only', () => {
  const recipe = { 'hermes-studio': { v: 1, picture: { kind: 'monogram', hue: 'rose', bytes: 10 } } };
  const form = card.createCardForm({ row: row({ has_avatar: true, ui_meta: recipe }), asset: null });
  assert.equal(form.current.picture.choice, 'monogram');
  assert.equal(form.noteAsset({ found: true, size: 99 }), true);
  assert.equal(form.current.picture.choice, 'elsewhere', 'another app replaced the picture');
  assert.equal(form.isDirty(), false);
  const touched = card.createCardForm({ row: row({ has_avatar: true, ui_meta: recipe }), asset: null });
  touched.setPicture({ choice: 'face' });
  assert.equal(touched.noteAsset({ found: true, size: 99 }), false, 'never under the user\'s hands');
  assert.equal(touched.current.picture.choice, 'face');
});

test('form: description over 500 characters is an error; markSaved keeps the rest changed', () => {
  const form = card.createCardForm({ row: row() });
  form.set('description', 'x'.repeat(501));
  assert.deepEqual(form.errors(), { description: 'too_long' });
  form.set('description', 'Short');
  form.set('title', 'Jeeves');
  form.setPicture({ choice: 'monogram' });
  form.markSaved(['title', 'description']);
  assert.deepEqual(Object.keys(form.changes()), ['picture']);
  form.markSaved(['picture']);
  assert.equal(form.isDirty(), false);
});

test('create: name rule, Shown as follows the name until typed, create params, identity steps', () => {
  const form = card.createCardForm({ mode: 'create', existing: ['default', 'bumble'] });
  assert.equal(form.isDirty(), false);
  assert.equal(form.errors().name.code, 'empty');
  const codes = (value) => { form.set('name', value); return form.errors().name?.code || 'ok'; };
  assert.equal(codes('Juniper'), 'uppercase');
  assert.equal(codes('my agent'), 'pattern');
  assert.equal(codes('hermes'), 'reserved');
  assert.equal(codes('bumble'), 'exists');
  assert.equal(codes('a'.repeat(65)), 'too_long');
  assert.equal(codes('juniper'), 'ok');
  assert.equal(form.current.title, 'Juniper', 'follows the name, capitalised');
  assert.deepEqual(form.createIdentityChanges(), { title: 'Juniper' });
  form.set('title', 'Research lead');
  form.set('name', 'juno');
  assert.equal(form.current.title, 'Research lead', 'stops following once typed');
  form.set('title', 'juno');
  assert.deepEqual(form.createIdentityChanges(), {}, 'the default shown name needs no write');
  form.setPicture({ choice: 'monogram', mark: 'book' });
  assert.deepEqual(form.createIdentityChanges(), { picture: { kind: 'monogram', hue: identity.autoHue('juno').id, mark: 'book' } }, 'auto hue from the new id');
  assert.deepEqual(form.createRequest(), { name: 'juno', no_alias: true });
  form.set('description', 'Butterflies');
  form.set('skills', 'none');
  assert.deepEqual(form.createRequest(), { name: 'juno', no_alias: true, description: 'Butterflies', no_skills: true });
  form.set('start', 'copy:bumble');
  assert.deepEqual(form.createRequest(), { name: 'juno', no_alias: true, description: 'Butterflies', clone_from: 'bumble' });
  form.set('start', 'copy:../etc');
  assert.equal(form.current.start, 'blank', 'junk start choices are refused');
  assert.equal(form.isDirty(), true);
  assert.equal(card.autoShownAs('ünïcode'), 'Ünïcode');
});

test('previews: face from the shown name, Auto hue, legacy shape drawn, pet shows the face, chosen picture', () => {
  const face = card.previewRecord({ choice: 'face' }, { agentId: 'bumble', shownName: 'Jeeves' });
  assert.equal(face.kind, 'face');
  assert.equal(face.faceSeed, 'Jeeves');
  assert.match(face.src, /^data:image\/svg\+xml;charset=utf-8,/);
  const mono = card.previewRecord({ choice: 'monogram', hue: 'auto', mark: 'initials', initials: '' }, { agentId: 'bumble', shownName: 'Jeeves' });
  assert.deepEqual(mono, { kind: 'monogram', hue: identity.autoHue('bumble').id, initials: 'Je' });
  const shape = identity.resolvePicture(row({ ui_meta: { 'hermes-bots': { imageKind: 'shape', shape: 'cloud', color: '#336699' } } }));
  const drawn = card.previewRecord({ choice: 'elsewhere', reason: 'shape' }, { agentId: 'bumble', elsewhere: shape });
  assert.equal(drawn.kind, 'legacy-shape');
  assert.match(drawn.src, /^data:image\/svg\+xml/, 'LO-W1C-1: the shape carries its own drawing');
  const pet = card.previewRecord({ choice: 'elsewhere', reason: 'pet' }, { agentId: 'atlas', shownName: 'Atlas', elsewhere: identity.resolvePicture({ name: 'atlas', ui_meta: { 'hermes-bots': { pet: 'fox' } } }) });
  assert.equal(pet.kind, 'face');
  assert.deepEqual(card.previewRecord({ choice: 'picture', image: { token: 'p1' } }, { previewSrc: PNG }), { kind: 'image', src: PNG });
  const summary = card.previewSummary({ choice: 'monogram', hue: 'teal', mark: 'leaf' }, { agentId: 'bumble', shownName: 'Bumble' }, tr);
  assert.equal(summary, 'Preview: shown as Bumble, Teal monogram with the Leaf mark.');
  assert.equal(card.previewSummary({ choice: 'face' }, { shownName: 'Bumble' }, tr), 'Preview: shown as Bumble, the Hermes face.');
});

test('pictureOf (for the Agents page): asset passed in, legacy shape with src, pet → face', () => {
  assert.equal(card.pictureOf(row({ has_avatar: true }), { asset: { found: true, src: PNG } }).kind, 'image');
  const shape = card.pictureOf(row({ ui_meta: { 'hermes-bots': { imageKind: 'shape', shape: 'drop', color: '#aa3300' } } }), { asset: { found: false } });
  assert.equal(shape.kind, 'legacy-shape');
  assert.match(shape.src, /^data:image\/svg\+xml/);
  assert.equal(card.pictureOf({ name: 'atlas', ui_meta: { 'hermes-bots': { pet: 'fox' } } }, { asset: { found: false } }).kind, 'face');
  assert.equal(card.pictureOf(row({ has_avatar: true, ui_meta: { 'hermes-studio': { v: 1, picture: { kind: 'monogram', hue: 'jade' } } } }), { asset: { found: true, src: PNG } }).kind, 'monogram');
});

test('saveFeedback: saved, conflict, partial (picture refused 4069), unverified, gone, failed', () => {
  const asked = { title: 'Jeeves', picture: { kind: 'picture' } };
  assert.deepEqual(card.saveFeedback({ ok: true }, asked), { state: 'saved', saved: ['title', 'picture'], failed: [], errorKeys: [], close: true });
  assert.equal(card.saveFeedback({ ok: false, code: 'conflict', saved: { picture: false } }, asked).state, 'conflict');
  const partial = card.saveFeedback({ ok: false, code: 'partial', saved: { picture: false, text: true }, errors: [{ part: 'picture', code: 'picture_too_large' }] }, asked);
  assert.deepEqual(partial.saved, ['title']);
  assert.deepEqual(partial.failed, ['picture']);
  assert.deepEqual(partial.errorKeys, ['errorHermesTooLarge']);
  assert.equal(tr(partial.errorKeys[0]), 'Hermes refused the picture because it’s over 2 MB.');
  const format = card.saveFeedback({ code: 'partial', saved: { text: true }, errors: [{ part: 'picture', code: 'picture_format' }] }, asked);
  assert.equal(tr(format.errorKeys[0]), 'Hermes takes PNG, JPEG or WebP pictures.');
  const desc = card.saveFeedback({ code: 'partial', saved: { picture: true, text: false }, errors: [{ part: 'description', code: 'description_refused' }] }, { picture: {}, description: 'x' });
  assert.deepEqual([desc.saved, desc.failed], [['picture'], ['description']]);
  assert.equal(card.saveFeedback({ code: 'unverified', errors: [{ part: 'verify', code: 'title_mismatch' }] }, asked).state, 'unverified');
  assert.deepEqual(card.saveFeedback({ code: 'agent_gone' }, asked).errorKeys, ['errorGone']);
  assert.deepEqual(card.saveFeedback({ code: 'failed', errors: [{ part: 'text', code: 'text_failed' }] }, { title: 'x' }).errorKeys, ['errorTextFailed']);
  assert.deepEqual(card.saveFeedback({ code: 'read_failed', errors: [] }, {}).errorKeys, ['errorRead']);
});

test('error keys: picture pipeline, create refusals, name verdicts', () => {
  assert.equal(card.pictureErrorKey('too_large'), 'errorTooLarge');
  assert.equal(card.pictureErrorKey('svg'), 'errorSvg');
  assert.equal(card.pictureErrorKey('too_many_pixels'), 'errorUnreadable');
  assert.equal(card.pictureErrorKey('not_image'), 'errorUnreadable');
  assert.equal(card.pictureErrorKey('output_too_large'), 'errorHermesTooLarge');
  assert.deepEqual(card.createRefusal({ code: 4062, message: "Profile 'juno' already exists" }), { field: 'name', key: 'nameExists' });
  assert.deepEqual(card.createRefusal({ code: 4062, message: "'tmp' is reserved" }), { field: 'name', key: 'nameReserved' });
  assert.deepEqual(card.createRefusal({ code: 4062, detail: { type: 'FileNotFoundError' }, message: 'source gone' }), { field: 'form', message: 'source gone' });
  assert.equal(card.createRefusal({ code: 5062, message: 'x' }), null);
  assert.equal(card.nameErrorKey({ code: 'empty' }), '');
  assert.equal(card.nameErrorKey({ code: 'too_long' }), 'namePattern');
  assert.equal(tr('namePattern'), 'Use lowercase letters, numbers, - or _ (up to 64 characters).');
  assert.equal(tr('nameExists', { name: 'juno' }), 'An agent called juno already exists.');
  assert.equal(tr('nameReserved', { name: 'tmp' }), 'tmp is reserved by Hermes.');
});

test('What it uses: counts from profiles.describe (hidden toolsets skipped, friendly model)', () => {
  const counts = card.usesCounts({
    model: { default: 'claude-haiku-4-5', provider: 'anthropic' },
    soul: 'x'.repeat(285),
    skills: [{ name: 'a' }, { name: 'b', enabled: false }, { name: 'c', enabled: true }, { name: '' }],
    toolsets: [{ name: 'web', enabled: true }, { name: 'files', enabled: true, configured: false }, { name: 'moa', enabled: true }, { name: 'x', enabled: false }],
  }, { modelName: (id) => (id === 'claude-haiku-4-5' ? 'Haiku 4.5' : id) });
  assert.deepEqual(counts, { model: 'claude-haiku-4-5', modelTitle: 'Haiku 4.5', instructions: 285, skills: { on: 2, total: 3 }, tools: { ready: 1, total: 3 } });
  assert.equal(card.usesCounts(null), null);
  assert.equal(card.usesCounts({ __proto__: { model: 'x' } }).model, '');
});

// A tiny Hermes for executeIdentitySave: profiles.list / get_asset / set_asset / configure with per-key CAS.
function fakeHermes(start) {
  const state = { row: structuredClone(start), asset: null, calls: [] };
  const client = {
    async request(method, params) {
      state.calls.push({ method, params: structuredClone(params) });
      if (method === 'profiles.list') return { profiles: [structuredClone(state.row)] };
      if (method === 'profiles.get_asset') return state.asset ? { found: true, size: state.asset.length, data: state.asset } : { found: false };
      if (method === 'profiles.set_asset') {
        if (params.clear) { state.asset = null; state.row.has_avatar = false; return { ok: true, asset: 'avatar', size: 0, removed: true }; }
        if (params.data.length > 200) { const e = new Error('too large'); e.code = 4069; throw e; }
        state.asset = params.data; state.row.has_avatar = true; return { ok: true, asset: 'avatar', size: params.data.length };
      }
      if (method === 'profiles.configure') {
        const applied = {};
        if (params.ui_meta) {
          const conflicts = {};
          for (const [key, rev] of Object.entries(params.ui_meta_expected_revisions || {})) if ((state.row.ui_meta_revisions[key] || 0) !== rev) conflicts[key] = { expected: rev, actual: state.row.ui_meta_revisions[key] || 0 };
          if (Object.keys(conflicts).length) return { ok: true, applied: { ui_meta: false, ui_meta_conflicts: conflicts, ui_meta_revisions: { ...state.row.ui_meta_revisions } } };
          for (const [key, value] of Object.entries(params.ui_meta)) {
            if (value === null) delete state.row.ui_meta[key]; else state.row.ui_meta[key] = value;
            state.row.ui_meta_revisions[key] = (state.row.ui_meta_revisions[key] || 0) + 1;
          }
          applied.ui_meta = true;
          applied.ui_meta_revisions = { ...state.row.ui_meta_revisions };
        }
        if (typeof params.description === 'string') { state.row.description = params.description; applied.description = true; }
        return { ok: true, applied };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  return { state, client };
}

test('save plan end to end: title + monogram write picture first, then hermes-bots + hermes-studio with CAS from the fill', async () => {
  const start = row();
  const { state, client } = fakeHermes(start);
  const form = card.createCardForm({ row: start });
  const base = write.identityBaseOf(start);
  form.set('title', 'Jeeves');
  form.setPicture({ choice: 'monogram', mark: 'leaf' });
  const changes = form.changes();
  const rendered = { ...changes, picture: { ...changes.picture, dataUrl: PNG, bytes: PNG.length } };
  const result = await write.executeIdentitySave({ client, name: 'bumble', changes: rendered, base });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(state.calls.map((c) => c.method), ['profiles.list', 'profiles.set_asset', 'profiles.configure', 'profiles.list', 'profiles.get_asset']);
  const configure = state.calls[2].params;
  assert.equal(configure.ui_meta['hermes-bots'].title, 'Jeeves');
  assert.equal(configure.ui_meta['hermes-bots'].imageKind, 'photo');
  assert.equal(configure.ui_meta['hermes-bots'].other, 'keep', 'other apps\' fields survive');
  assert.deepEqual(configure.ui_meta['hermes-studio'], { v: 1, picture: { kind: 'monogram', hue: identity.autoHue('bumble').id, mark: 'leaf', bytes: PNG.length } });
  assert.deepEqual(configure.ui_meta_expected_revisions, { 'hermes-bots': 3, 'hermes-studio': 0 });
  assert.equal('description' in configure, false, 'description only when edited');
  assert.equal(card.saveFeedback(result, changes).close, true);
});

test('conflict while the card was open: nothing written; Save mine sends again from conflict.base', async () => {
  const start = row();
  const { state, client } = fakeHermes(start);
  const form = card.createCardForm({ row: start });
  const base = write.identityBaseOf(start);
  state.row.ui_meta['hermes-bots'].title = 'Their Title';
  state.row.ui_meta_revisions['hermes-bots'] = 4; // another app saved
  form.set('title', 'Mine');
  const first = await write.executeIdentitySave({ client, name: 'bumble', changes: form.changes(), base });
  assert.equal(first.code, 'conflict');
  assert.deepEqual(first.conflict.keys, ['hermes-bots']);
  assert.equal(state.calls.filter((c) => c.method === 'profiles.configure').length, 0, 'never a silent overwrite');
  assert.equal(card.saveFeedback(first, form.changes()).state, 'conflict');
  const mine = await write.executeIdentitySave({ client, name: 'bumble', changes: form.changes(), base: first.conflict.base });
  assert.equal(mine.ok, true);
  assert.equal(state.row.ui_meta['hermes-bots'].title, 'Mine');
});

test('partial save: a refused picture (4069) still saves the shown name; the card keeps the picture changed', async () => {
  const start = row();
  const { state, client } = fakeHermes(start);
  const form = card.createCardForm({ row: start });
  form.set('title', 'Jeeves');
  form.setPicture({ choice: 'picture', image: { token: 'p1', bytes: new Uint8Array([1]) } });
  const changes = form.changes();
  const big = `data:image/png;base64,${'A'.repeat(400)}`;
  const result = await write.executeIdentitySave({ client, name: 'bumble', changes: { title: 'Jeeves', picture: { kind: 'picture', dataUrl: big, bytes: 300 } }, base: write.identityBaseOf(start) });
  assert.equal(result.code, 'partial');
  const feedback = card.saveFeedback(result, changes);
  assert.deepEqual(feedback.saved, ['title']);
  assert.deepEqual(feedback.errorKeys, ['errorHermesTooLarge']);
  form.markSaved(feedback.saved);
  assert.deepEqual(Object.keys(form.changes()), ['picture']);
  assert.equal(state.row.ui_meta['hermes-bots'].title, 'Jeeves');
  assert.equal(state.row.has_avatar, false, 'imageKind never names a missing asset');
  assert.equal(state.row.ui_meta['hermes-bots'].imageKind, undefined);
});

test('Hermes face over another app\'s asset: clear, then the face fields chat-core writes', async () => {
  const start = row({ has_avatar: true });
  const { state, client } = fakeHermes(start);
  state.asset = PNG;
  const form = card.createCardForm({ row: start, asset: { found: true, size: PNG.length } });
  form.setPicture({ choice: 'face' });
  const result = await write.executeIdentitySave({ client, name: 'bumble', changes: form.changes(), base: write.identityBaseOf(start, { assetSize: PNG.length }) });
  assert.equal(result.ok, true, JSON.stringify(result));
  const setAsset = state.calls.find((c) => c.method === 'profiles.set_asset').params;
  assert.deepEqual(setAsset, { name: 'bumble', asset: 'avatar', clear: true });
  const bots = state.calls.find((c) => c.method === 'profiles.configure').params.ui_meta['hermes-bots'];
  assert.equal(bots.imageKind, 'shape');
  assert.equal(bots.pet, null);
});
