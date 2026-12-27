// Capiz, Stage 3 (F2 s3-model): the one module that writes an agent's identity (shown name, description,
// picture) to Hermes (DESIGN-3 §6.4, §6.5, §14). Pure: the gateway client is injected (`{ request(method, params) }`,
// e.g. `{ request: (m, p) => api.rpc(m, p) }`), so node tests drive it with a fake client.
//
// Save order (§6.5):
//   1. read a fresh row (profiles.list {include_sessions:false}): ui_meta, ui_meta_revisions, has_avatar;
//   2. picture first, only when it changed (profiles.set_asset: PNG data URL, or clear:true for the Hermes face and
//      Remove), so `imageKind` never names an asset that doesn't exist; 4069 / 4070 mapped;
//   3. then profiles.configure with per-key revision compare-and-set (`ui_meta_expected_revisions`), sending only what
//      changed: `description` only if edited, `hermes-bots` only for a title or picture change (the read fields
//      spread, so `pet`, `shape`, `color` and other apps' fields survive unless the user picked something new),
//      `hermes-studio` only with a picture change (Q4 = yes until answered);
//   4. a conflict stops: no second write until the caller asks again (Save mine). The check starts when the card was
//      filled, not at save time: the caller passes `base` = identityBaseOf(the row the card was filled from, {assetSize}),
//      and after the fresh read any key the save will write, or the avatar (has_avatar, size), that differs from `base`
//      is a conflict before anything is written; configure's CAS uses `base`'s revisions. Save mine calls again with
//      `base: result.conflict.base`. (The milliseconds between the fresh read and set_asset stay open: Hermes 1.0.7 has
//      no compare-and-set for assets.)
//   5. verify: profiles.list (title, description) and, after a picture write, profiles.get_asset (found as expected);
//   6. a partial save reports exactly which parts saved.
// The Hermes face fields are pinned to what chat-core's Edit bot sheet writes for its default face (sidepanel.js
// writeBotProfileToServer, `choice.kind === 'clear' || 'blobatar'` → `{ pet: null, imageKind: 'shape' }`, line 19519 as
// of P0) and a picture to `{ pet: null, imageKind: 'photo' }` (line 19518); a node test reads those lines.

import { botsMetaOf, cleanDisplayName, graphemes, HUE_IDS, MARK_IDS, profileIdOf, safeObject } from './team-model.mjs';
import { stripInvisibles } from './text-safety.mjs';

/** Hermes' profile id rule (HA/hermes_constants.py PROFILE_ID_RE) and reserved names (HA/hermes_cli/profiles.py
 *  `_RESERVED_NAMES`); the same as studio/pages/agents/logic.mjs, which moves to this export in W2 (T2). */
export const AGENT_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const RESERVED_AGENT_NAMES = Object.freeze(['hermes', 'default', 'test', 'tmp', 'root', 'sudo']);

/**
 * A new agent's folder name → `{ ok, code, suggestion? }`. Codes: empty, too_long, uppercase (the lower-case name would
 * pass; `suggestion` holds it), pattern, reserved, exists. `existing` = the served agent ids.
 */
export function validateAgentName(raw, existing = []) {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) return { ok: false, code: 'empty' };
  if (name.length > 64) return { ok: false, code: 'too_long' };
  if (!AGENT_NAME_RE.test(name)) {
    const lower = name.toLowerCase();
    if (lower !== name && AGENT_NAME_RE.test(lower)) return { ok: false, code: 'uppercase', suggestion: lower };
    return { ok: false, code: 'pattern' };
  }
  if (RESERVED_AGENT_NAMES.includes(name)) return { ok: false, code: 'reserved' };
  const taken = (Array.isArray(existing) ? existing : []).map((item) => String(profileIdOf(item) || '').toLowerCase());
  if (taken.includes(name)) return { ok: false, code: 'exists' };
  return { ok: true, code: '' };
}

/** profiles.create params for the card's create mode: always `no_alias: true` (no ~/.local/bin wrapper; S10). */
export function createAgentParams({ name, description, cloneFrom, noSkills } = {}) {
  const params = { name: String(name || '').trim(), no_alias: true };
  const text = typeof description === 'string' ? description.trim().slice(0, 500) : '';
  if (text) params.description = text;
  if (typeof cloneFrom === 'string' && AGENT_NAME_RE.test(cloneFrom)) params.clone_from = cloneFrom;
  if (noSkills === true) params.no_skills = true;
  return params;
}

/** The `hermes-bots` fields for the Hermes face (chat-core's default face choice) and for a picture or monogram. */
export const FACE_FIELDS = Object.freeze({ pet: null, imageKind: 'shape' });
export const PHOTO_FIELDS = Object.freeze({ pet: null, imageKind: 'photo' });

export const SET_ASSET_ERRORS = Object.freeze({ 4069: 'picture_too_large', 4070: 'picture_format' });
const TITLE_MAX = 120; // chat-core's sheet caps titles at 120 (saveBotProfileSheet)
const DESCRIPTION_MAX = 500;

function errorCodeOf(error) {
  const code = Number(error?.code ?? error?.rpcCode);
  return Number.isFinite(code) ? code : 0;
}

function isReadOnlyError(error) {
  return error?.kind === 'readonly' || error?.reason === 'studio_readonly';
}

/** A set_asset failure → 'picture_too_large' (4069) | 'picture_format' (4070) | 'read_only' | 'picture_failed'. */
export function mapSetAssetError(error) {
  if (isReadOnlyError(error)) return 'read_only';
  return SET_ASSET_ERRORS[errorCodeOf(error)] || 'picture_failed';
}

const PICTURE_KINDS = new Set(['face', 'remove', 'monogram', 'picture']);
const PNG_DATA_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

function normalisePictureChange(picture) {
  const value = safeObject(picture);
  if (!value || !PICTURE_KINDS.has(value.kind)) return null;
  if (value.kind === 'face' || value.kind === 'remove') return { kind: value.kind };
  if (typeof value.dataUrl !== 'string' || value.dataUrl.length > 2_800_000 || !PNG_DATA_RE.test(value.dataUrl)) return { kind: value.kind, invalid: true };
  const recipe = { kind: value.kind === 'monogram' ? 'monogram' : 'picture' };
  if (value.kind === 'monogram') {
    if (typeof value.hue === 'string' && HUE_IDS.includes(value.hue)) recipe.hue = value.hue;
    if (typeof value.mark === 'string' && MARK_IDS.includes(value.mark)) recipe.mark = value.mark;
    const initials = typeof value.initials === 'string'
      ? graphemes(stripInvisibles(value.initials.slice(0, 256).normalize('NFC')).replace(/\s+/g, '')).slice(0, 2).join('')
      : '';
    if (initials) recipe.initials = initials;
  }
  if (Number.isSafeInteger(value.bytes) && value.bytes > 0) recipe.bytes = value.bytes;
  return { kind: value.kind, dataUrl: value.dataUrl, recipe };
}

function revision(row, key) {
  const value = safeObject(row?.ui_meta_revisions)?.[key];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

const META_KEYS = Object.freeze(['hermes-bots', 'hermes-studio']);

/**
 * The card's starting point for the conflict check (§6.5 step 4): take it from the row the card was filled from (and
 * again from `result.base` after a save, `result.conflict.base` for Save mine). `assetSize` = the avatar's size when the
 * card loaded it (the asset cache's `peek(id).size`); pass it whenever the row has an avatar, or a picture change
 * reports conflict ['avatar'] once (fail closed).
 */
export function identityBaseOf(row, { assetSize } = {}) {
  const base = { revisions: Object.fromEntries(META_KEYS.map((key) => [key, revision(row, key)])), hasAvatar: row?.has_avatar === true };
  if (base.hasAvatar && Number.isSafeInteger(assetSize) && assetSize >= 0) base.assetSize = assetSize;
  return base;
}

/** A caller's `base` → the same shape, or null when it is missing or malformed (the save then writes nothing). */
function normaliseBase(base) {
  const value = safeObject(base);
  const revisions = safeObject(value?.revisions);
  if (!revisions || typeof value.hasAvatar !== 'boolean') return null;
  const clean = { revisions: {}, hasAvatar: value.hasAvatar };
  for (const key of META_KEYS) {
    const n = revisions[key] === undefined ? 0 : revisions[key];
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return null;
    clean.revisions[key] = n;
  }
  if (value.assetSize !== undefined) {
    if (!Number.isSafeInteger(value.assetSize) || value.assetSize < 0) return null;
    if (clean.hasAvatar) clean.assetSize = value.assetSize;
  }
  return clean;
}

/**
 * The writes for `changes` against a fresh `row` (pure; no I/O). `changes` = `{ title?, description?, picture? }`:
 *   - `title`: the shown name the user typed (cleaned; '' or null removes the title, so Hermes' name shows);
 *   - `description`: the text (trimmed, ≤ 500);
 *   - `picture`: `{ kind: 'face'|'remove' }` or `{ kind: 'monogram'|'picture', dataUrl, bytes, hue?, mark?, initials? }`.
 * Options: `studioKey` (write `hermes-studio`; default true = Q4's recommended answer), `pictureDone` (the asset was
 * already written by an earlier attempt: skip set_asset, still write the metadata), `baseRevisions` (the CAS revisions
 * the card started from; default: the row's own).
 * → `{ name, setAsset: params|null, configure: params|null, expect: { title?, description?, assetFound? }, invalid? }`.
 */
export function planIdentitySave(row, changes = {}, { studioKey = true, pictureDone = false, baseRevisions = null } = {}) {
  const casRevision = (key) => (baseRevisions ? baseRevisions[key] ?? 0 : revision(row, key));
  const name = profileIdOf(row);
  const change = safeObject(changes) || {};
  const plan = { name, setAsset: null, configure: null, expect: {} };
  const picture = 'picture' in change ? normalisePictureChange(change.picture) : null;
  if ('picture' in change && change.picture != null && !picture) return { ...plan, invalid: 'picture' };
  if (picture?.invalid) return { ...plan, invalid: 'picture' };
  const hasTitle = 'title' in change;
  const title = hasTitle ? cleanDisplayName(typeof change.title === 'string' ? change.title : '', { max: TITLE_MAX }) : '';
  const hasDescription = typeof change.description === 'string';
  const description = hasDescription ? change.description.trim().slice(0, DESCRIPTION_MAX) : '';

  if (picture) {
    const clear = picture.kind === 'face' || picture.kind === 'remove';
    if (!pictureDone) plan.setAsset = clear ? { name, asset: 'avatar', clear: true } : { name, asset: 'avatar', data: picture.dataUrl };
    plan.expect.assetFound = !clear;
    if (!clear && picture.recipe.bytes) plan.expect.assetBytes = picture.recipe.bytes;
  }

  const configure = { name };
  const uiMeta = {};
  const expected = {};
  if (hasTitle || picture) {
    const read = botsMetaOf(row) || {};
    const bots = { ...read };
    if (hasTitle) bots.title = title || null;
    if (picture) {
      const clear = picture.kind === 'face' || picture.kind === 'remove';
      Object.assign(bots, clear ? FACE_FIELDS : PHOTO_FIELDS);
      // The user picked something new: a legacy shape set by another app must not keep showing instead of the face.
      if (clear && (read.shape != null || read.color != null)) Object.assign(bots, { shape: null, color: null });
    }
    uiMeta['hermes-bots'] = bots;
    expected['hermes-bots'] = casRevision('hermes-bots');
  }
  if (picture && studioKey) {
    const clear = picture.kind === 'face' || picture.kind === 'remove';
    uiMeta['hermes-studio'] = clear ? null : { v: 1, picture: picture.recipe };
    expected['hermes-studio'] = casRevision('hermes-studio');
  }
  if (Object.keys(uiMeta).length) {
    configure.ui_meta = uiMeta;
    configure.ui_meta_expected_revisions = expected;
  }
  if (hasDescription) configure.description = description;
  if (configure.ui_meta || hasDescription) plan.configure = configure;
  if (hasTitle) plan.expect.title = title;
  if (hasDescription) plan.expect.description = description;
  return plan;
}

async function readRow(client, name) {
  const listed = await client.request('profiles.list', { include_sessions: false });
  const rows = Array.isArray(listed?.profiles) ? listed.profiles : [];
  return rows.find((candidate) => profileIdOf(candidate) === name) || null;
}

function titleOf(row) {
  return cleanDisplayName(botsMetaOf(row)?.title, { max: TITLE_MAX });
}

/** The ui_meta revisions an answer reports, for the keys Capiz writes (numbers only). */
function revisionsOf(value) {
  const map = safeObject(value) || {};
  const out = {};
  for (const key of META_KEYS) if (typeof map[key] === 'number' && Number.isSafeInteger(map[key]) && map[key] >= 0) out[key] = map[key];
  return out;
}

const baseFrom = (revisions, hasAvatar, assetSize) => identityBaseOf({ ui_meta_revisions: revisions, has_avatar: hasAvatar }, { assetSize });

/**
 * Run a save. `client.request(method, params)` → the RPC answer (throws on gateway errors, with `code`).
 * Options: `base` (required when the save writes a title or a picture: `identityBaseOf(row the card was filled from,
 * {assetSize})`; missing or malformed → code 'invalid', nothing written), `studioKey`, `pictureDone` (see
 * planIdentitySave), `readOnly` (refuse before any call).
 * → `{ ok, code?, saved: { picture, text }, conflict?: { keys, revisions, base }, errors: [{ part, code }], row, base? }`:
 *   code 'agent_gone' (the row is gone), 'read_only', 'invalid', 'conflict' (someone else changed a key this save
 *   writes, or the avatar, since `base`: `keys` ⊂ hermes-bots | hermes-studio | avatar; nothing written, unless the
 *   picture was written in the milliseconds before configure's CAS failed: then `saved.picture` is true. The caller
 *   offers Use theirs / Save mine; Save mine calls again with `base: conflict.base`, plus `pictureDone: true` when
 *   `saved.picture`), 'partial' (some parts saved; `errors` names the rest), 'unverified' (written but the verification
 *   read disagrees). `base` (once the save reached configure or the asset): the card's new starting point if it stays
 *   open (what it started from plus exactly what this save wrote).
 */
export async function executeIdentitySave({ client, name, changes = {}, base = null, studioKey = true, pictureDone = false, readOnly = false } = {}) {
  const result = { ok: false, saved: { picture: false, text: false }, errors: [], row: null };
  if (readOnly) return { ...result, code: 'read_only' };
  if (!client || typeof client.request !== 'function' || !name) return { ...result, code: 'invalid' };
  let row;
  try { row = await readRow(client, name); } catch (error) {
    return { ...result, code: isReadOnlyError(error) ? 'read_only' : 'read_failed', errors: [{ part: 'read', code: 'read_failed' }] };
  }
  if (!row) return { ...result, code: 'agent_gone' };
  const start = normaliseBase(base);
  const plan = planIdentitySave(row, changes, { studioKey, pictureDone, baseRevisions: start?.revisions });
  if (plan.invalid) return { ...result, code: 'invalid', errors: [{ part: plan.invalid, code: 'invalid' }], row };

  // 1b. the conflict check against the card's starting point, before anything is written (§6.5 step 4)
  const metaKeys = Object.keys(plan.configure?.ui_meta || {});
  const touchesPicture = 'assetFound' in plan.expect;
  let freshSize; // the avatar's size now, read only when a picture change meets an existing avatar
  if (metaKeys.length || touchesPicture) {
    if (!start) return { ...result, code: 'invalid', errors: [{ part: 'base', code: 'invalid' }], row };
    if (touchesPicture && row.has_avatar === true) {
      try {
        const asset = await client.request('profiles.get_asset', { name, asset: 'avatar' });
        if (asset?.found === true && Number.isSafeInteger(asset.size)) freshSize = asset.size;
      } catch (error) {
        return { ...result, code: isReadOnlyError(error) ? 'read_only' : 'read_failed', errors: [{ part: 'read', code: 'read_failed' }], row };
      }
    }
    const keys = metaKeys.filter((key) => revision(row, key) !== start.revisions[key]);
    // An avatar the card knew without its size counts as changed (fail closed; conflict.base then carries the size).
    const avatarChanged = (row.has_avatar === true) !== start.hasAvatar || (start.hasAvatar && freshSize !== start.assetSize);
    if (touchesPicture && avatarChanged) keys.push('avatar');
    if (keys.length) {
      const revisions = Object.fromEntries(metaKeys.map((key) => [key, revision(row, key)]));
      // Save mine's starting point: the card's own view, plus the current state of exactly what conflicted.
      const next = { ...start.revisions };
      for (const key of keys) if (key !== 'avatar') next[key] = revision(row, key);
      const avatar = keys.includes('avatar') ? [row.has_avatar === true, freshSize] : [start.hasAvatar, start.assetSize];
      return { ...result, code: 'conflict', conflict: { keys, revisions, base: baseFrom(next, ...avatar) }, row };
    }
  }

  // 2. picture first
  let pictureOk = pictureDone || !plan.setAsset;
  let writtenSize;
  if (plan.setAsset) {
    try {
      const answer = await client.request('profiles.set_asset', plan.setAsset);
      pictureOk = answer?.ok === true;
      if (!pictureOk) result.errors.push({ part: 'picture', code: 'picture_failed' });
      else if (plan.expect.assetFound) writtenSize = Number.isSafeInteger(answer?.size) && answer.size > 0 ? answer.size : plan.expect.assetBytes;
    } catch (error) {
      pictureOk = false;
      result.errors.push({ part: 'picture', code: mapSetAssetError(error) });
    }
  }
  const wantsPicture = Boolean(plan.setAsset) || (pictureDone && touchesPicture);
  result.saved.picture = Boolean(plan.setAsset) && pictureOk;
  // The avatar as this card now knows it (its starting point, or exactly what it just wrote).
  const avatarNow = result.saved.picture ? [plan.expect.assetFound, writtenSize] : [start ? start.hasAvatar : row.has_avatar === true, start ? start.assetSize : undefined];

  // 3. configure (without the picture metadata when the picture was refused)
  let configure = plan.configure;
  if (configure && wantsPicture && !pictureOk) {
    const textOnly = planIdentitySave(row, { ...('title' in changes ? { title: changes.title } : {}), ...(typeof changes.description === 'string' ? { description: changes.description } : {}) }, { studioKey, baseRevisions: start?.revisions });
    configure = textOnly.configure;
  }
  let textOk = !configure;
  let appliedRevisions = {};
  let metaWritten = false;
  if (configure) {
    let answer;
    try { answer = await client.request('profiles.configure', configure); } catch (error) {
      result.errors.push({ part: 'text', code: isReadOnlyError(error) ? 'read_only' : 'text_failed' });
      answer = null;
    }
    const applied = safeObject(answer?.applied) || {};
    if (configure.ui_meta && applied.ui_meta !== true) {
      if (applied.ui_meta_conflicts) {
        const conflicts = safeObject(applied.ui_meta_conflicts) || {};
        const revisions = revisionsOf(applied.ui_meta_revisions);
        return {
          ...result,
          ok: false,
          code: 'conflict',
          conflict: { keys: Object.keys(conflicts).filter((key) => META_KEYS.includes(key)), revisions, base: baseFrom({ ...start.revisions, ...revisions }, ...avatarNow) },
          row,
        };
      }
      if (answer) result.errors.push({ part: 'text', code: 'text_refused' });
    } else if (answer) {
      textOk = true;
      if (configure.ui_meta) { metaWritten = true; appliedRevisions = revisionsOf(applied.ui_meta_revisions); }
    }
    if (answer && typeof configure.description === 'string' && applied.description !== true) {
      textOk = false;
      result.errors.push({ part: 'description', code: 'description_refused' });
    }
  }
  result.saved.text = Boolean(configure) && textOk;

  // 5. verify
  let verified = null;
  try { verified = await readRow(client, name); } catch { verified = null; }
  result.row = verified || row;
  if (!verified) {
    result.errors.push({ part: 'verify', code: 'verify_failed' });
  } else {
    if (result.saved.text && 'title' in plan.expect && titleOf(verified) !== plan.expect.title) result.errors.push({ part: 'verify', code: 'title_mismatch' });
    if (result.saved.text && 'description' in plan.expect && String(verified.description || '').trim() !== plan.expect.description) result.errors.push({ part: 'verify', code: 'description_mismatch' });
  }
  if (result.saved.picture) {
    try {
      const asset = await client.request('profiles.get_asset', { name, asset: 'avatar' });
      const found = asset?.found === true;
      if (found !== plan.expect.assetFound) result.errors.push({ part: 'verify', code: 'asset_mismatch' });
      else if (found && plan.expect.assetBytes && Number.isSafeInteger(asset?.size) && asset.size !== plan.expect.assetBytes) result.errors.push({ part: 'verify', code: 'asset_mismatch' });
    } catch {
      result.errors.push({ part: 'verify', code: 'verify_failed' });
    }
  }
  // The card's new starting point: what it started from plus the revisions Hermes reported for what this save wrote
  // (an older Hermes without them: the verify read's).
  const written = metaWritten ? Object.keys(configure.ui_meta) : [];
  const nextRevisions = { ...(start ? start.revisions : identityBaseOf(result.row).revisions) };
  for (const key of written) nextRevisions[key] = key in appliedRevisions ? appliedRevisions[key] : revision(result.row, key);
  result.base = baseFrom(nextRevisions, ...avatarNow);

  const failedParts = result.errors.filter((error) => error.part !== 'verify');
  const verifyErrors = result.errors.filter((error) => error.part === 'verify');
  if (!failedParts.length && !verifyErrors.length) return { ...result, ok: true };
  if (!failedParts.length) return { ...result, code: 'unverified' };
  const anySaved = result.saved.picture || result.saved.text;
  return { ...result, code: anySaved ? 'partial' : (failedParts.every((error) => error.code === 'read_only') ? 'read_only' : 'failed') };
}
