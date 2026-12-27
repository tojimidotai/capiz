// Capiz, Stage 3 (T2 s3-card): the agent card (DESIGN-3 §6). One sheet that customises an agent (shown name,
// description, picture) and creates new ones, opened wherever the agent appears (shelf, switcher, composer To menu, Room
// details, the Agents page) through `window.__hsTeam.openAgentCard(name | {create:true, focus?})`.
//
// - Reads (all Tier A in the read-only test): profiles.list {include_sessions:false} (the row), profiles.get_asset
//   (the picture, through one shared asset cache), profiles.describe (What it uses).
// - Writes only through lib/agent-identity-write.mjs (§6.5): picture first (profiles.set_asset), then profiles.configure
//   with per-key compare-and-set from the revisions the card was filled with (`identityBaseOf`), verification, conflict
//   (Use theirs / Save mine, never a silent overwrite) and partial-save reporting. Create sends profiles.create through
//   `createAgentParams` (always no_alias:true), waits for Hermes to serve it, then the identity steps.
// - Pictures go through team/picture.mjs in this (sandboxed) content process: magic-byte check, size and pixel caps,
//   re-encode to a clean 512 px PNG. Monograms are drawn by renderMonogramPng. Nothing here builds markup from strings:
//   every text from Hermes or another app is set with textContent (kit.h `text`), names are cleaned by team-model.
// - Read-only test: a "Read-only test" capsule; Save and Create are disabled with the reason; previews still update.
// - The card is listed in the unsaved-changes registry while it holds changes (kit.sheet isDirty, DESIGN-3 §10.1).
// - Behind the Capiz flag `hs.studio.flags.agentCard` (on unless a stored value says otherwise): with the flag off,
//   `openAgentCard` is not registered and the Agents page keeps its Stage 2 sheets.
//
// Pure parts (node-tested): the form model (`createCardForm`), the picture state and preview record, the save-result
// rendering (`saveFeedback`), "What it uses" counts, the flag rule. No DOM access at import time.

import * as kit from '../kit.mjs';
import { hermes, isAbort } from '../api.mjs';
import { pageStrings } from '../i18n.mjs';
import { studioStore } from '../store.mjs';
import { dirty as dirtyRegistry } from '../dirty.mjs';
import * as fmt from '../format.mjs';
import {
  HUES, MARKS, autoHue, hueById, markById, initialsFor, cleanInitials, readIdentity, resolvePicture, pictureSrc,
  createAssetCache, faceImage,
} from './identity.mjs';
import { normalisePicture, renderMonogramPng, cropRect, PICTURE_LIMITS } from './picture.mjs';
import { validateAgentName, createAgentParams, identityBaseOf, executeIdentitySave } from '../../lib/agent-identity-write.mjs';
import { cleanDisplayName, graphemes, profileIdOf, safeObject, shownNameOf, PROFILE_ID_RE } from '../../lib/team-model.mjs';
import { rediscoverStudioGateway } from '../../lib/gateway-native.mjs';
import { onStudioCommand } from '../../lib/studio-native.mjs';
import STRINGS from './strings-card.mjs';

const t = pageStrings('card', STRINGS);

export const CARD_FLAG_KEY = 'flags.agentCard';
export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 500;
export const CREATE_TIMEOUT_MS = 300_000;
export const SLOW_AFTER_MS = 5_000;
const PICTURE_EXTENSIONS = Object.freeze(['png', 'jpg', 'jpeg', 'heic', 'webp', 'gif']);
const HIDDEN_TOOLSETS = Object.freeze(['discord', 'discord_admin', 'yuanbao', 'context_engine', 'moa']); // the Tools page's HIDDEN list
const ZOOM_MAX = 4;

// ---------------------------------------------------------------------------------------------------------------
// Flag

/** The card flag: a stored boolean wins; otherwise on (DESIGN-3 §16.2). */
export function cardFlagOn({ stored } = {}) {
  return typeof stored === 'boolean' ? stored : true;
}

// ---------------------------------------------------------------------------------------------------------------
// Small pure helpers

const clean = (value) => (typeof value === 'string' ? value.trim() : '');

/** The shown name a new agent gets while the user hasn't typed one: the folder name with its first letter capitalised. */
export function autoShownAs(name) {
  const text = clean(name).slice(0, 64);
  if (!text) return '';
  const letters = graphemes(text);
  return `${letters[0].toLocaleUpperCase()}${letters.slice(1).join('')}`;
}

/** The title as it would be saved (cleaned, ≤ 120 graphemes); '' = no title. */
export function cleanTitle(value) {
  return cleanDisplayName(typeof value === 'string' ? value : '', { max: TITLE_MAX });
}

/** The hue id a monogram choice resolves to ('auto' → the agent's hash hue). */
export function resolveHueId(picture, agentId) {
  const hue = picture?.hue;
  return hue && hue !== 'auto' && hueById(hue) ? hue : autoHue(agentId).id;
}

/** The initials a monogram shows: the typed ones (cleaned, ≤ 2 graphemes) or the ones from the shown name. */
export function resolveInitials(picture, shownName) {
  return cleanInitials(picture?.initials || '') || initialsFor(shownName || '?');
}

const ESSENTIAL_SKILLS = Object.freeze(['hermes-agent']); // the Skills page counts it as on

function listOf(payload, key) {
  if (Array.isArray(payload)) return payload;
  const value = safeObject(payload)?.[key];
  return Array.isArray(value) ? value : null;
}

function toolCounts(list) {
  const seen = new Set();
  const tools = [];
  for (const raw of list) {
    const name = clean(raw?.name);
    if (!name || seen.has(name) || HIDDEN_TOOLSETS.includes(name)) continue;
    seen.add(name);
    tools.push({ enabled: raw.enabled === true, configured: raw.configured !== false });
  }
  return { ready: tools.filter((row) => row.enabled && row.configured).length, total: tools.length };
}

/**
 * "What it uses" counts (§6.2): the model and instruction length from profiles.describe; skills and tools from the same
 * reads and rules the Skills and Tools pages (and the Agents Overview) use (GET /api/skills, GET /api/tools/toolsets),
 * with describe's lists as the fallback, so the numbers match those pages.
 */
export function usesCounts(describe, { modelName = (id) => id, skills: skillsPayload = null, toolsets: toolsPayload = null } = {}) {
  const d = safeObject(describe);
  const restSkills = listOf(skillsPayload, 'skills');
  const restTools = listOf(toolsPayload, 'toolsets');
  if (!d && !restSkills && !restTools) return null;
  const modelRow = safeObject(d?.model);
  const model = clean(modelRow ? modelRow.default : d?.model);
  const soul = typeof d?.soul === 'string' ? d.soul : '';
  let skills = null;
  if (restSkills) {
    const rows = restSkills.filter((row) => row && clean(row.name));
    skills = { on: rows.filter((row) => ESSENTIAL_SKILLS.includes(clean(row.name)) || row.enabled !== false).length, total: rows.length };
  } else if (Array.isArray(d?.skills)) {
    const rows = d.skills.filter((row) => row && clean(row.name));
    skills = { on: rows.filter((row) => row.enabled !== false).length, total: rows.length };
  }
  const tools = restTools ? toolCounts(restTools) : (Array.isArray(d?.toolsets) ? toolCounts(d.toolsets) : null);
  let friendly = model;
  try { friendly = model ? (modelName(model) || model) : ''; } catch { friendly = model; }
  return {
    model,
    modelTitle: cleanDisplayName(friendly, { max: 60 }),
    instructions: d ? soul.length : null,
    skills,
    tools,
  };
}

/** A 4062/4061 create refusal → `{ field: 'name', key }` or `{ field: 'form', message }`, null for other errors. */
export function createRefusal(error) {
  const code = Number(error?.code);
  if (code !== 4062 && code !== 4061) return null;
  const type = clean(error?.detail?.type || error?.data?.type);
  const message = clean(error?.fullMessage ?? error?.message);
  if (type === 'FileExistsError' || /already exists/i.test(message)) return { field: 'name', key: 'nameExists' };
  if (/reserved/i.test(message)) return { field: 'name', key: 'nameReserved' };
  if (code === 4061 || type === 'ValueError' || /\bname\b|invalid/i.test(message)) return { field: 'name', key: 'namePattern' };
  return { field: 'form', message };
}

/** A name verdict (validateAgentName) → the strings key of its inline error, or '' (empty names show no error). */
export function nameErrorKey(verdict) {
  switch (verdict?.code) {
    case 'too_long':
    case 'pattern': return 'namePattern';
    case 'uppercase': return 'nameUppercase';
    case 'reserved': return 'nameReserved';
    case 'exists': return 'nameExists';
    default: return '';
  }
}

/** A picture pipeline or set_asset error code → the strings key the card shows. */
export function pictureErrorKey(code) {
  switch (code) {
    case 'too_large': return 'errorTooLarge';
    case 'svg': return 'errorSvg';
    case 'output_too_large':
    case 'picture_too_large': return 'errorHermesTooLarge';
    case 'picture_format': return 'errorHermesFormat';
    case 'picture_failed': return 'errorPictureFailed';
    case 'read_only': return 'errorReadOnly';
    default: return 'errorUnreadable';
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Picture state (pure)
//
// `picture` = { choice: 'face'|'monogram'|'picture'|'elsewhere', hue: 'auto'|<hue id>, mark: 'initials'|<mark id>,
//               initials: string, image: null | { token, bytes?, width, height, existing? }, crop: {zoom, panX, panY},
//               reason?: 'asset'|'shape'|'pet' (for 'elsewhere') }

const DEFAULT_CROP = Object.freeze({ zoom: 1, panX: 0, panY: 0 });

function clampCrop(crop) {
  const zoom = Math.min(ZOOM_MAX, Math.max(1, Number(crop?.zoom) || 1));
  const panX = Math.min(1, Math.max(-1, Number(crop?.panX) || 0));
  const panY = Math.min(1, Math.max(-1, Number(crop?.panY) || 0));
  return { zoom, panX, panY };
}

/**
 * The picture choice the card opens on for a validated identity (`readIdentity(row)`). `asset` = the loaded avatar
 * (`{found, size?, src?}`) or null while it loads. A Capiz recipe whose bytes match the asset is Capiz's own choice;
 * an asset without a matching recipe, a legacy shape or a pet is "Set in another Hermes app" (§6.3).
 */
export function initialPicture(identity, { asset = null, agentId = '' } = {}) {
  const id = identity?.id || agentId;
  const base = { choice: 'face', hue: 'auto', mark: 'initials', initials: '', image: null, crop: { ...DEFAULT_CROP } };
  const recipe = identity?.recipe || null;
  const sizeKnown = asset && asset.found === true && Number.isSafeInteger(asset.size);
  const bytesMatch = (r) => r.bytes === undefined || !sizeKnown || asset.size === r.bytes;
  if (identity?.hasAvatar && asset?.found !== false) {
    if (recipe?.kind === 'monogram' && bytesMatch(recipe)) {
      const hue = recipe.hue && recipe.hue !== autoHue(id).id ? recipe.hue : 'auto';
      return { ...base, choice: 'monogram', hue, mark: recipe.mark || 'initials', initials: recipe.initials || '' };
    }
    if (recipe?.kind === 'picture' && bytesMatch(recipe)) {
      return { ...base, choice: 'picture', image: { token: 'existing', existing: true, src: asset?.src || '' } };
    }
    return { ...base, choice: 'elsewhere', reason: 'asset' };
  }
  if (identity?.legacyShape) return { ...base, choice: 'elsewhere', reason: 'shape' };
  if (identity?.pet) return { ...base, choice: 'elsewhere', reason: 'pet' };
  return base;
}

/** A string that changes exactly when the saved picture would change. */
export function pictureSignature(picture, agentId) {
  const p = picture || {};
  if (p.choice === 'monogram') {
    const initials = p.mark === 'initials' ? cleanInitials(p.initials || '') : '';
    return `monogram:${resolveHueId(p, agentId)}:${p.mark || 'initials'}:${initials}`;
  }
  if (p.choice === 'picture') {
    if (p.image?.existing) return 'picture:existing';
    const crop = clampCrop(p.crop);
    return `picture:${p.image?.token || ''}:${crop.zoom.toFixed(3)}:${crop.panX.toFixed(3)}:${crop.panY.toFixed(3)}`;
  }
  if (p.choice === 'elsewhere') return 'elsewhere';
  return 'face';
}

/**
 * The record the live previews draw (kit.agentAvatar): the face for the current shown name, the monogram as chosen,
 * the chosen picture (`previewSrc` = its cropped preview), or for "elsewhere" what the agent shows today (`elsewhere`
 * = resolvePicture of the row, a legacy shape carrying its own drawing).
 */
export function previewRecord(picture, { agentId = '', shownName = '', previewSrc = '', elsewhere = null } = {}) {
  const p = picture || {};
  const seedName = shownName || agentId || '?';
  if (p.choice === 'monogram') {
    const hue = resolveHueId(p, agentId);
    const record = { kind: 'monogram', hue, initials: resolveInitials(p, seedName) };
    if (p.mark && p.mark !== 'initials' && markById(p.mark)) record.mark = p.mark;
    return record;
  }
  if (p.choice === 'picture') {
    const src = p.image?.existing ? (p.image.src || previewSrc) : previewSrc;
    if (src) return { kind: 'image', src };
  }
  if (p.choice === 'elsewhere' && elsewhere && typeof elsewhere === 'object') {
    if (elsewhere.kind === 'legacy-shape' && !elsewhere.src) return { ...elsewhere, src: pictureSrc(elsewhere) };
    return elsewhere;
  }
  const face = faceImage(seedName);
  if (face) return { kind: 'face', faceSeed: seedName, src: face.src, color: face.tint };
  return { kind: 'fallback', hue: autoHue(agentId || seedName).id, initials: initialsFor(seedName) };
}

/** The words of the polite preview summary ("Preview: shown as Bumble, Teal monogram with the Leaf mark."). */
export function previewSummary(picture, { agentId = '', shownName = '' } = {}, tr = t) {
  const p = picture || {};
  let words;
  if (p.choice === 'monogram') {
    const hue = tr(`hue_${resolveHueId(p, agentId)}`);
    words = p.mark && p.mark !== 'initials' && markById(p.mark)
      ? tr('describeMonogramMark', { hue, mark: tr(`mark_${p.mark}`) })
      : tr('describeMonogramInitials', { hue, initials: resolveInitials(p, shownName) });
  } else if (p.choice === 'picture') words = tr('describePicture');
  else if (p.choice === 'elsewhere' && p.reason !== 'pet') words = tr('describeElsewhere');
  else words = tr('describeFace');
  return tr('previewSummary', { name: shownName || agentId, picture: words });
}

// ---------------------------------------------------------------------------------------------------------------
// The form model (pure)

/**
 * The card's form. `mode` 'customise' (needs `row`, a profiles.list row) or 'create' (`existing` = taken agent ids,
 * `served` = agents a copy can start from). `asset` = the loaded avatar or null.
 * → { mode, agentId, current, initial, set(key, value), setPicture(partial), refill(row, {asset}), noteAsset(asset),
 *     shownName(), isDirty(), errors(), changes(), createRequest(), createIdentityChanges(), markSaved(parts),
 *     pictureChanged() }
 */
export function createCardForm({ mode = 'customise', row = null, existing = [], asset = null } = {}) {
  const creating = mode === 'create';
  const form = {
    mode: creating ? 'create' : 'customise',
    agentId: creating ? '' : profileIdOf(row),
    identity: null,
    current: null,
    initial: null,
    existing: (Array.isArray(existing) ? existing : []).map((item) => profileIdOf(item)).filter(Boolean),
  };

  function fill(nextRow, nextAsset) {
    if (creating) {
      form.identity = null;
      form.current = { name: '', title: '', titleEdited: false, description: '', picture: initialPicture(null), start: 'blank', skills: 'builtin' };
    } else {
      const identity = readIdentity(nextRow || {});
      form.identity = identity;
      form.agentId = identity.id || form.agentId;
      form.current = {
        name: form.agentId,
        title: identity.title || identity.shownName || form.agentId,
        titleEdited: false,
        description: identity.description,
        picture: initialPicture(identity, { asset: nextAsset, agentId: form.agentId }),
        start: 'blank',
        skills: 'builtin',
      };
    }
    snapshot();
  }

  function snapshot() {
    form.initial = {
      title: cleanTitle(form.current.title),
      description: clean(form.current.description),
      pictureSig: pictureSignature(form.current.picture, form.agentId),
      picture: { ...form.current.picture },
    };
  }

  form.shownName = () => {
    if (creating) return cleanTitle(form.current.title) || clean(form.current.name);
    return cleanTitle(form.current.title) || shownNameOf({ name: form.agentId, display_name: form.identity?.shownName }) || form.agentId;
  };

  form.set = (key, value) => {
    const c = form.current;
    if (key === 'name') {
      c.name = typeof value === 'string' ? value : '';
      if (creating && !c.titleEdited) c.title = autoShownAs(c.name);
    } else if (key === 'title') {
      c.title = typeof value === 'string' ? value : '';
      if (creating) c.titleEdited = true;
    } else if (key === 'description') c.description = typeof value === 'string' ? value : '';
    else if (key === 'start') c.start = typeof value === 'string' && (value === 'blank' || /^copy:[a-z0-9][a-z0-9_-]{0,63}$/.test(value)) ? value : 'blank';
    else if (key === 'skills') c.skills = value === 'none' ? 'none' : 'builtin';
    return form;
  };

  form.setPicture = (partial = {}) => {
    const next = { ...form.current.picture, ...partial };
    if (next.choice !== 'elsewhere') delete next.reason;
    if (next.choice !== 'picture') next.image = null;
    if (next.hue !== 'auto' && !hueById(next.hue)) next.hue = 'auto';
    if (next.mark !== 'initials' && !markById(next.mark)) next.mark = 'initials';
    next.initials = cleanInitials(next.initials || '');
    next.crop = clampCrop(next.crop);
    form.current.picture = next;
    return form;
  };

  /** Another read of the row (Use theirs, or the agent changed): everything refills, the edits go. */
  form.refill = (nextRow, { asset: nextAsset = null } = {}) => { fill(nextRow, nextAsset); return form; };

  /** The avatar finished loading: the opening choice may change (a recipe whose bytes no longer match), unless touched. */
  form.noteAsset = (nextAsset) => {
    if (creating || !form.identity) return false;
    if (pictureSignature(form.current.picture, form.agentId) !== form.initial.pictureSig) return false;
    const next = initialPicture(form.identity, { asset: nextAsset, agentId: form.agentId });
    form.current.picture = next;
    form.initial.picture = { ...next };
    form.initial.pictureSig = pictureSignature(next, form.agentId);
    return true;
  };

  form.pictureChanged = () => pictureSignature(form.current.picture, form.agentId) !== form.initial.pictureSig;

  form.isDirty = () => {
    const c = form.current;
    if (creating) {
      return Boolean(clean(c.name) || (c.titleEdited && clean(c.title)) || clean(c.description) || c.picture.choice !== 'face'
        || c.start !== 'blank' || c.skills !== 'builtin');
    }
    return cleanTitle(c.title) !== form.initial.title || clean(c.description) !== form.initial.description || form.pictureChanged();
  };

  form.errors = () => {
    const out = {};
    if (creating) {
      const verdict = validateAgentName(form.current.name, form.existing);
      if (!verdict.ok) out.name = verdict;
    }
    if (clean(form.current.description).length > DESCRIPTION_MAX) out.description = 'too_long';
    return out;
  };

  function pictureJob() {
    const p = form.current.picture;
    if (p.choice === 'face') return { kind: 'face' };
    if (p.choice === 'monogram') {
      const job = { kind: 'monogram', hue: resolveHueId(p, form.agentId || form.current.name) };
      if (p.mark && p.mark !== 'initials') job.mark = p.mark;
      else job.initials = resolveInitials(p, form.shownName());
      return job;
    }
    if (p.choice === 'picture' && p.image && !p.image.existing) return { kind: 'picture', image: p.image, crop: clampCrop(p.crop) };
    return null;
  }

  /**
   * Customise: the change set for executeIdentitySave, before pictures are rendered: `{ title?, description?,
   * picture?: {kind:'face'} | {kind:'monogram', hue, mark?, initials?} | {kind:'picture', image, crop} }`.
   */
  form.changes = () => {
    const c = form.current;
    const out = {};
    if (cleanTitle(c.title) !== form.initial.title) out.title = cleanTitle(c.title);
    if (clean(c.description) !== form.initial.description) out.description = clean(c.description);
    if (form.pictureChanged()) {
      const job = pictureJob();
      if (job) out.picture = job;
    }
    return out;
  };

  /** Create: the profiles.create params (always no_alias:true). */
  form.createRequest = () => {
    const c = form.current;
    return createAgentParams({
      name: c.name,
      description: c.description,
      cloneFrom: c.start.startsWith('copy:') ? c.start.slice(5) : undefined,
      noSkills: !c.start.startsWith('copy:') && c.skills === 'none',
    });
  };

  /** Create: the identity steps after the agent exists, only for a shown name or picture that differs from the default. */
  form.createIdentityChanges = () => {
    const c = form.current;
    const out = {};
    const name = clean(c.name);
    const title = cleanTitle(c.title);
    if (title && title !== name) out.title = title;
    if (c.picture.choice !== 'face') {
      const previous = form.agentId;
      form.agentId = name;
      const job = pictureJob();
      form.agentId = previous;
      if (job) out.picture = job;
    }
    return out;
  };

  /** Parts that reached Hermes (a partial save): they become the new starting point, the rest stays changed. */
  form.markSaved = (parts = []) => {
    const list = new Set(parts);
    if (list.has('title')) form.initial.title = cleanTitle(form.current.title);
    if (list.has('description')) form.initial.description = clean(form.current.description);
    if (list.has('picture')) {
      form.initial.pictureSig = pictureSignature(form.current.picture, form.agentId);
      form.initial.picture = { ...form.current.picture };
    }
    return form;
  };

  fill(row, asset);
  return form;
}

// ---------------------------------------------------------------------------------------------------------------
// Save results (pure)

const ERROR_KEYS = Object.freeze({
  picture_too_large: 'errorHermesTooLarge',
  picture_format: 'errorHermesFormat',
  picture_failed: 'errorPictureFailed',
  text_failed: 'errorTextFailed',
  text_refused: 'errorTextFailed',
  description_refused: 'errorDescriptionFailed',
  read_only: 'errorReadOnly',
  read_failed: 'errorRead',
  verify_failed: 'errorUnverified',
  title_mismatch: 'errorUnverified',
  description_mismatch: 'errorUnverified',
  asset_mismatch: 'errorUnverified',
  invalid: 'errorRead',
});

/**
 * What the card shows after executeIdentitySave (`changes` = what was asked): `{ state, saved: [parts], failed:
 * [parts], errorKeys: [keys], close }`. state: 'saved' (closes), 'conflict', 'partial', 'unverified', 'gone',
 * 'read_only', 'failed'. Parts: 'title' | 'description' | 'picture'.
 */
export function saveFeedback(result, changes = {}) {
  const asked = ['title', 'description', 'picture'].filter((part) => part in (changes || {}));
  const r = result && typeof result === 'object' ? result : {};
  const errors = Array.isArray(r.errors) ? r.errors : [];
  const failed = new Set();
  for (const error of errors) {
    if (error?.part === 'picture') failed.add('picture');
    else if (error?.part === 'text') { if ('title' in changes) failed.add('title'); if ('picture' in changes && !r.saved?.picture) failed.add('picture'); }
    else if (error?.part === 'description') failed.add('description');
  }
  const keys = [...new Set(errors.map((error) => ERROR_KEYS[error?.code] || (error?.part === 'verify' ? 'errorUnverified' : 'errorRead')))];
  if (r.ok) return { state: 'saved', saved: asked, failed: [], errorKeys: [], close: true };
  if (r.code === 'conflict') return { state: 'conflict', saved: r.saved?.picture ? ['picture'] : [], failed: [], errorKeys: [], close: false };
  if (r.code === 'agent_gone') return { state: 'gone', saved: [], failed: asked, errorKeys: ['errorGone'], close: false };
  if (r.code === 'read_only') return { state: 'read_only', saved: [], failed: asked, errorKeys: ['errorReadOnly'], close: false };
  if (r.code === 'unverified') return { state: 'unverified', saved: asked, failed: [], errorKeys: ['errorUnverified'], close: false };
  if (r.code === 'partial') {
    const saved = asked.filter((part) => !failed.has(part) && (part !== 'picture' || r.saved?.picture));
    return { state: 'partial', saved, failed: asked.filter((part) => !saved.includes(part)), errorKeys: keys.filter((key) => key !== 'errorUnverified'), close: false };
  }
  return { state: 'failed', saved: [], failed: asked, errorKeys: keys.length ? keys : ['errorRead'], close: false };
}

// ---------------------------------------------------------------------------------------------------------------
// Shared reads

const client = Object.freeze({ request: (method, params) => hermes.rpc(method, params) });

/** The one asset cache for the card and for `pictureOf` (profiles.get_asset; ≤ 4 parallel reads, freshness window). */
export const assetCache = createAssetCache({ fetchAsset: (id) => hermes.rpc('profiles.get_asset', { name: id, asset: 'avatar' }) });

async function readRow(name) {
  const listed = await hermes.rpc('profiles.list', { include_sessions: false });
  const rows = Array.isArray(listed?.profiles) ? listed.profiles : [];
  return { row: rows.find((candidate) => profileIdOf(candidate) === name) || null, rows };
}

/**
 * The picture record for a roster row, for any surface that only has the row (the Agents page): `asset` =
 * `{found, src?, size?}` when the caller already read the avatar, else the shared cache is used. A legacy shape carries
 * its own drawing as `src` (DESIGN-3 §3.2 item 2).
 */
export function pictureOf(row, { asset = undefined } = {}) {
  const cache = asset && typeof asset === 'object' ? { peek: () => asset } : assetCache;
  const record = resolvePicture(row, cache);
  return record.kind === 'legacy-shape' && !record.src ? { ...record, src: pictureSrc(record) } : record;
}

function emitTeamChanged(reason, profile) {
  try { globalThis.dispatchEvent?.(new CustomEvent('hs:team-changed', { detail: { reason, profile, source: 'card' } })); } catch { /* no window */ }
}

function refreshChatAgents() {
  try { void globalThis.__hsApp?.refreshAgents?.(); } catch { /* optional hook */ }
}

function decodeBase64(text) {
  try {
    const raw = atob(String(text || ''));
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
    return out;
  } catch { return null; }
}

// ---------------------------------------------------------------------------------------------------------------
// The sheet (DOM)

let openCard = null;

/**
 * Open the card: `openAgentCard('bumble')`, `openAgentCard({name:'bumble', focus:'description'})` or
 * `openAgentCard({create:true})`. One card at a time (a second call brings the open one forward). Resolves when the
 * sheet closes: `{ ok, saved?, created?, navigated? }`.
 */
export async function openAgentCard(target = {}) {
  const opts = typeof target === 'string' ? { name: target } : (target && typeof target === 'object' ? { ...target } : {});
  const create = opts.create === true;
  const name = create ? '' : clean(opts.name);
  if (!create && !PROFILE_ID_RE.test(name)) return { ok: false, code: 'invalid' };
  if (!globalThis.document) return { ok: false, code: 'no_document' };
  if (openCard) { openCard.bringForward(); return openCard.result; }
  const card = buildCard({ create, name, focus: clean(opts.focus) });
  openCard = card;
  card.result.finally(() => { if (openCard === card) openCard = null; });
  return card.result;
}

/** Bytes from a drop or paste handled elsewhere (chat-core's stageFiles target 'picture', W3) → the open card. */
export async function dropPicture(item = {}) {
  if (!openCard) return { ok: false, code: 'no_card' };
  let bytes = null;
  if (item.bytes instanceof Uint8Array) bytes = item.bytes;
  else if (item.bytes instanceof ArrayBuffer) bytes = new Uint8Array(item.bytes);
  else if (typeof item.base64 === 'string' && item.base64.length <= Math.ceil(PICTURE_LIMITS.maxBytes / 3) * 4 + 8) bytes = decodeBase64(item.base64);
  else if (item.file && typeof item.file.arrayBuffer === 'function') {
    if (Number(item.file.size) > PICTURE_LIMITS.maxBytes) return openCard.acceptPicture({ tooLarge: true });
    bytes = new Uint8Array(await item.file.arrayBuffer());
  }
  if (!bytes) return { ok: false, code: 'empty' };
  return openCard.acceptPicture({ bytes, via: 'drop' });
}

/** Harness/debug view of the open card (no text from Hermes beyond what the card already shows). */
export function cardState() {
  return openCard ? openCard.debug() : null;
}

function buildCard({ create, name, focus }) {
  const h = kit.h;
  const readOnly = () => hermes.readOnly === true;
  let resolveResult;
  const result = new Promise((resolve) => { resolveResult = resolve; });
  let outcome = { ok: false };
  let sheet = null;
  let closed = false;
  let gone = false;
  let saving = false;
  let base = null;
  let elsewhereRecord = null;
  let asset = null;
  let assetReady = Promise.resolve(null);
  let describe = null;
  let skillsPayload = null;
  let toolsPayload = null;
  let preview = { canvas: null, width: 0, height: 0, src: '' };
  let summaryTimer = 0;
  let previewFrame = 0;
  let elapsedTimer = 0;
  const cleanups = [];
  let form = createCardForm({ mode: create ? 'create' : 'customise', row: create ? null : { name } });
  const servedChoices = [];

  // ---------- previews (Seen as) ----------
  const avatarSidebar = kit.agentAvatar({ size: 44, label: '', seed: name });
  const avatarChat = kit.agentAvatar({ size: 28, label: '', seed: name });
  const avatarRoom = kit.agentAvatar({ size: 24, label: '', seed: name });
  const nameSidebar = h('span', { class: 'hs-card-prev-name is-pin' });
  const nameChat = h('span', { class: 'hs-card-prev-name' });
  const nameRoom = h('span', { class: 'hs-card-prev-name' });
  const roomSlot = h('span', { class: 'hs-card-prev-room' });
  const previewBlock = (label, ...children) => h('div', { class: 'hs-card-prev' }, h('span', { class: 'hs-card-prev-label', text: label }), ...children);
  const seen = h('div', {
    class: 'hs-card-seen',
    dataset: { hsDrop: 'picture' },
  },
  h('p', { class: 'hs-card-seen-title', text: t('seenAs') }),
  h('div', { class: 'hs-card-prevs', attrs: { 'aria-hidden': 'true' } },
    previewBlock(t('seenSidebar'), h('div', { class: 'hs-card-pin' }, avatarSidebar.el, nameSidebar)),
    previewBlock(t('seenChat'), h('div', { class: 'hs-card-msg' }, avatarChat.el,
      h('div', { class: 'hs-card-msg-text' }, h('div', { class: 'hs-card-msg-head' }, nameChat, h('span', { class: 'hs-card-msg-time', text: t('sampleTime') })),
        h('p', { class: 'hs-card-msg-line', text: t('sampleChat') })))),
    previewBlock(t('seenRoom'), h('div', { class: 'hs-card-msg is-room' }, roomSlot, avatarRoom.el,
      h('div', { class: 'hs-card-msg-text' }, h('div', { class: 'hs-card-msg-head' }, nameRoom),
        h('p', { class: 'hs-card-msg-line', text: t('sampleRoom') }))))),
  h('p', { class: 'hs-card-drop-hint', text: t('dropHint') }));
  const summary = h('p', { class: 'hs-card-sr', attrs: { role: 'status', 'aria-live': 'polite' } });

  // ---------- form rows ----------
  function formRow(label, control, { help = '', id = '' } = {}) {
    const controlEl = control?.el || control;
    const target = controlEl?.matches?.('input, textarea, button') ? controlEl : controlEl?.querySelector?.('input, textarea, button');
    const fid = id || `hsCard${Math.random().toString(36).slice(2, 8)}`;
    if (target && !target.id) target.id = fid;
    const helpEl = h('p', { class: 'hs-card-help', text: help, hidden: !help });
    const errorEl = h('p', { class: 'hs-card-error', hidden: true, attrs: { role: 'alert' } });
    const node = h('div', { class: 'hs-card-row' },
      h('label', { class: 'hs-card-label', text: label, attrs: { for: target?.id || null } }),
      h('div', { class: 'hs-card-control' }, controlEl, helpEl, errorEl));
    return {
      el: node,
      help: helpEl,
      setHelp(text) { helpEl.textContent = String(text || ''); helpEl.hidden = !text; },
      setError(text) {
        errorEl.replaceChildren(...(text ? [kit.icon('error', { size: 12 }), h('span', { text })] : []));
        errorEl.hidden = !text;
        node.classList.toggle('has-error', Boolean(text));
        if (target) target.setAttribute('aria-invalid', text ? 'true' : 'false');
      },
    };
  }

  const nameInput = kit.textInput({ value: '', placeholder: 'juniper' });
  nameInput.el.setAttribute('autocapitalize', 'off');
  nameInput.el.setAttribute('spellcheck', 'false');
  nameInput.el.maxLength = 64;
  const nameRow = formRow(t('fieldName'), nameInput, { help: t('nameHelp') });
  const titleInput = kit.textInput({ value: '' });
  titleInput.el.maxLength = TITLE_MAX;
  const titleRow = formRow(t('fieldShownAs'), titleInput, { help: create ? t('shownAsHelpCreate') : t('shownAsHelp', { name }) });
  const descInput = kit.textInput({ value: '', multiline: true, rows: 2, placeholder: t('descriptionPlaceholder') });
  descInput.el.maxLength = DESCRIPTION_MAX + 200;
  const descRow = formRow(t('fieldDescription'), descInput, { help: t('descriptionHelp') });

  // Picture: pop-up + help, the monogram block, the crop block.
  const pictureItems = () => {
    const c = form.current.picture;
    const items = [];
    if (c.choice === 'elsewhere') items.push({ id: 'elsewhere', title: t('pictureElsewhere'), enabled: false });
    items.push({ id: 'face', title: t('pictureFace') }, { id: 'monogram', title: t('pictureMonogram') }, { id: 'choose', title: t('pictureChoose') },
      { separator: true }, { id: 'remove', title: t('pictureRemove'), enabled: c.choice === 'monogram' || c.choice === 'picture' });
    return items;
  };
  const popupValue = () => ({ face: 'face', monogram: 'monogram', picture: 'choose', elsewhere: 'elsewhere' }[form.current.picture.choice] || 'face');
  const picturePopup = kit.popup({ label: t('fieldPicture'), items: pictureItems(), value: popupValue(), ariaLabel: t('fieldPicture'), countsAsFilter: false, onChange: (id) => { void pickPictureItem(id); } });
  const pictureRow = formRow(t('fieldPicture'), picturePopup);

  const hueCaption = h('span', { class: 'hs-card-mono-caption' });
  let swatches = null;
  let glyphs = null;
  const swatchSlot = h('div', { class: 'hs-card-mono-wells' });
  const glyphSlot = h('div', { class: 'hs-card-mono-marks' });
  const initialsInput = kit.textInput({ value: '' });
  initialsInput.el.maxLength = 16;
  initialsInput.el.classList.add('hs-card-initials');
  initialsInput.el.setAttribute('autocapitalize', 'characters');
  initialsInput.el.setAttribute('spellcheck', 'false');
  const initialsLine = h('div', { class: 'hs-card-mono-line is-initials' },
    h('label', { class: 'hs-card-mono-label', text: t('fieldInitials'), attrs: { for: 'hsCardInitials' } }),
    h('div', { class: 'hs-card-mono-field' }, initialsInput.el, h('span', { class: 'hs-card-help is-inline', text: t('initialsHelp') })));
  initialsInput.el.id = 'hsCardInitials';
  const monoInner = h('div', { class: 'hs-card-mono-inner' },
    h('div', { class: 'hs-card-mono-line' }, h('span', { class: 'hs-card-mono-label', text: t('fieldColour') }), h('div', { class: 'hs-card-mono-field' }, swatchSlot, hueCaption)),
    h('div', { class: 'hs-card-mono-line' }, h('span', { class: 'hs-card-mono-label', text: t('fieldMark') }), h('div', { class: 'hs-card-mono-field' }, glyphSlot)),
    initialsLine,
    h('p', { class: 'hs-card-help', text: t('helpMonogram') }));
  const monoBlock = h('div', { class: 'hs-card-mono' }, monoInner);

  const cropCanvas = globalThis.document.createElement('canvas');
  cropCanvas.width = 192;
  cropCanvas.height = 192;
  cropCanvas.className = 'hs-card-crop-canvas';
  const cropCircle = h('div', { class: 'hs-card-crop-circle', tabIndex: 0, attrs: { role: 'group', 'aria-label': t('cropLabel'), title: t('cropHint') } }, cropCanvas);
  const zoomRange = h('input', { class: 'hs-card-crop-zoom', type: 'range', attrs: { min: '1', max: String(ZOOM_MAX), step: '0.05', 'aria-label': t('cropZoom') } });
  zoomRange.value = '1';
  const zoomOut = kit.button({ icon: 'minus', kind: 'plain', size: 'small', ariaLabel: t('cropZoomOut'), title: t('cropZoomOut'), onClick: () => nudgeZoom(-0.25) });
  const zoomIn = kit.button({ icon: 'plus', kind: 'plain', size: 'small', ariaLabel: t('cropZoomIn'), title: t('cropZoomIn'), onClick: () => nudgeZoom(0.25) });
  const chooseAnother = kit.button({ label: t('chooseAnother'), kind: 'secondary', size: 'small', onClick: () => { void choosePicture(); } });
  const cropControls = h('div', { class: 'hs-card-crop-controls' }, h('div', { class: 'hs-card-crop-zoomrow' }, zoomOut.el, zoomRange, zoomIn.el), chooseAnother.el);
  const cropBlock = h('div', { class: 'hs-card-crop', hidden: true }, cropCircle, cropControls);
  pictureRow.el.querySelector('.hs-card-control').append(monoBlock, cropBlock);

  // Create-only rows.
  const startPopup = kit.popup({ label: t('fieldStart'), items: [{ id: 'blank', title: t('startBlank') }], value: 'blank', ariaLabel: t('fieldStart'), countsAsFilter: false, onChange: (id) => { form.set('start', id); syncAll(); } });
  const startRow = formRow(t('fieldStart'), startPopup);
  const skillsGroup = h('div', { class: 'hs-card-radios', attrs: { role: 'radiogroup', 'aria-label': t('fieldSkills') } });
  const skillRadio = (value, label) => {
    const input = h('input', { type: 'radio', attrs: { name: 'hsCardSkills', value } });
    input.addEventListener('change', () => { if (input.checked) { form.set('skills', value); syncAll(); } });
    return { input, el: h('label', { class: 'hs-card-radio' }, input, h('span', { text: label })) };
  };
  const skillsBuiltin = skillRadio('builtin', t('skillsBuiltin'));
  const skillsNone = skillRadio('none', t('skillsNone'));
  skillsBuiltin.input.checked = true;
  skillsGroup.append(skillsBuiltin.el, skillsNone.el);
  const skillsRow = formRow(t('fieldSkills'), skillsGroup, { help: t('skillsHelp') });
  const createNote = h('p', { class: 'hs-card-note' }, kit.icon('info', { size: 13 }), h('span', { class: 'hs-card-note-text' }));
  const activityPhase = h('span', { class: 'hs-card-activity-phase' });
  const activityElapsed = h('span', { class: 'hs-card-activity-elapsed', text: '0:00' });
  const activity = h('div', { class: 'hs-card-activity', hidden: true, attrs: { role: 'status', 'aria-live': 'polite' } },
    h('div', { class: 'hs-card-activity-head' }, activityPhase, activityElapsed),
    h('div', { class: 'hs-k-progress is-indeterminate', attrs: { role: 'progressbar', 'aria-label': t('titleCreate') } }, h('span', { class: 'hs-k-progress-fill' })));

  // What it uses (customise).
  const usesRows = {
    model: kit.row({ id: 'card-model', kv: true, leading: 'cpu', title: t('usesModel'), meta: t('usesUnknown'), accessory: 'chevron', onOpen: () => { void openLinked('model'); } }),
    instructions: kit.row({ id: 'card-instructions', kv: true, leading: 'edit', title: t('usesInstructions'), meta: t('usesUnknown'), accessory: 'chevron', onOpen: () => { void openLinked('instructions'); } }),
    skills: kit.row({ id: 'card-skills', kv: true, leading: 'skills', title: t('usesSkills'), meta: t('usesUnknown'), accessory: 'chevron', onOpen: () => { void openLinked('skills'); } }),
    tools: kit.row({ id: 'card-tools', kv: true, leading: 'tools', title: t('usesTools'), meta: t('usesUnknown'), accessory: 'chevron', onOpen: () => { void openLinked('tools'); } }),
  };
  const usesGroup = kit.insetGroup({ title: t('usesTitle'), rows: Object.values(usesRows), footer: t('usesFooter') });
  usesGroup.el.classList.add('hs-card-uses');

  const banner = h('div', { class: 'hs-card-banner', hidden: true, attrs: { role: 'alert' } });
  const status = h('div', { class: 'hs-card-status', hidden: true });
  const formCol = h('div', { class: 'hs-card-form' },
    create ? nameRow.el : null, titleRow.el, descRow.el, pictureRow.el,
    create ? startRow.el : null, create ? skillsRow.el : null, create ? createNote : null,
    create ? null : usesGroup.el, activity, status);
  const body = h('div', { class: ['hs-card', create ? 'is-create' : 'is-customise'] }, banner, h('div', { class: 'hs-card-grid' }, seen, formCol), summary);

  // ---------- rendering ----------
  function shown() { return form.shownName() || (create ? autoShownAs(form.current.name) : name) || '?'; }
  /** The name Hermes has for the agent now (dialog titles name the agent, not the text being typed). */
  function knownName() { return create ? shown() : (form.identity?.shownName || name); }

  function renderPreviews() {
    const agentId = create ? clean(form.current.name) : form.agentId;
    const label = shown();
    const record = previewRecord(form.current.picture, { agentId, shownName: label, previewSrc: preview.src, elsewhere: elsewhereRecord });
    for (const avatar of [avatarSidebar, avatarChat, avatarRoom]) avatar.set({ picture: record, label });
    nameSidebar.textContent = label;
    nameChat.textContent = label;
    nameRoom.textContent = label;
    roomSlot.replaceChildren(kit.roomTile({ members: [{ picture: record, label }, { picture: { kind: 'monogram', hue: 'graphite', initials: ' ' }, label: '' }, { picture: { kind: 'monogram', hue: 'iris', initials: ' ' }, label: '' }], size: 20, label: t('sampleRoomName') }).el);
    clearTimeout(summaryTimer);
    summaryTimer = setTimeout(() => { if (!closed) summary.textContent = previewSummary(form.current.picture, { agentId, shownName: label }); }, 400);
  }

  function renderMonogramControls() {
    const p = form.current.picture;
    const agentId = create ? clean(form.current.name) || 'new' : form.agentId;
    const auto = autoHue(agentId);
    const autoName = t(`hue_${auto.id}`);
    swatches = kit.swatches({
      items: HUES.map((hue) => ({ id: hue.id, label: t(`hue_${hue.id}`), a: hue.top.toLowerCase(), b: hue.bottom.toLowerCase() })),
      value: p.hue || 'auto',
      auto: { label: t('hueAutoLabel', { hue: autoName }), resolved: auto.id },
      columns: 7,
      label: t('fieldColour'),
      onChange: (id) => { form.setPicture({ hue: id }); syncAll({ keepMono: true }); },
    });
    swatchSlot.replaceChildren(swatches.el);
    hueCaption.textContent = p.hue === 'auto' || !p.hue ? t('hueAutoNamed', { hue: autoName }) : t(`hue_${p.hue}`);
    const initials = resolveInitials(p, shown());
    glyphs = kit.glyphPicker({
      items: [{ id: 'initials', label: t('markInitialsNamed', { initials }), text: initials }, ...MARKS.map((mark) => ({ id: mark.id, label: t(`mark_${mark.id}`), glyph: mark.icon }))],
      value: p.mark || 'initials',
      columns: 9,
      label: t('fieldMark'),
      onChange: (id) => { form.setPicture({ mark: id }); syncAll({ keepMono: true }); },
    });
    glyphSlot.replaceChildren(glyphs.el);
  }

  function syncMonogramCaption() {
    const p = form.current.picture;
    const agentId = create ? clean(form.current.name) || 'new' : form.agentId;
    hueCaption.textContent = p.hue === 'auto' || !p.hue ? t('hueAutoNamed', { hue: t(`hue_${autoHue(agentId).id}`) }) : t(`hue_${p.hue}`);
    initialsLine.hidden = p.mark !== 'initials';
    const tile = glyphSlot.querySelector('[data-id="initials"]');
    const initials = resolveInitials(p, shown());
    if (tile) {
      const text = tile.querySelector('.hs-k-gp-text');
      if (text) text.textContent = graphemes(initials).slice(0, 2).join('');
      tile.setAttribute('aria-label', t('markInitialsNamed', { initials }));
      tile.title = t('markInitialsNamed', { initials });
    }
  }

  function renderPictureRow({ keepMono = false } = {}) {
    const p = form.current.picture;
    picturePopup.setItems(pictureItems());
    picturePopup.set(popupValue());
    const isMono = p.choice === 'monogram';
    if (isMono && !keepMono) renderMonogramControls();
    monoBlock.classList.toggle('is-open', isMono);
    monoBlock.inert = !isMono;
    monoBlock.setAttribute('aria-hidden', String(!isMono));
    if (isMono) syncMonogramCaption();
    const cropping = p.choice === 'picture' && p.image && !p.image.existing && Boolean(preview.canvas);
    cropBlock.hidden = !(p.choice === 'picture');
    cropCircle.hidden = !cropping;
    cropControls.querySelector('.hs-card-crop-zoomrow').hidden = !cropping;
    if (cropping) zoomRange.value = String(p.crop.zoom);
    let help = '';
    if (p.choice === 'face') help = t('helpFace');
    else if (p.choice === 'picture') help = t('helpPicture');
    else if (p.choice === 'elsewhere') help = p.reason === 'pet' ? t('helpPet', { name: shown() }) : t('helpElsewhere');
    pictureRow.setHelp(help);
  }

  function renderUses() {
    const counts = usesCounts(describe, { modelName: fmt.modelName, skills: skillsPayload, toolsets: toolsPayload });
    const set = (rowHandle, value, title = '') => rowHandle.update({ meta: title ? h('span', { text: value, title }) : value });
    if (!counts) {
      for (const handle of Object.values(usesRows)) set(handle, t('usesUnknown'));
      return;
    }
    set(usesRows.model, counts.model ? counts.modelTitle : t('usesNoModel'), counts.model || '');
    set(usesRows.instructions, counts.instructions === null ? t('usesUnknown') : (counts.instructions ? t('usesInstructionsCount', { count: fmt.num ? fmt.num(counts.instructions) : counts.instructions }) : t('usesInstructionsNone')));
    set(usesRows.skills, counts.skills ? t('usesSkillsCount', { on: counts.skills.on, total: counts.skills.total }) : t('usesUnknown'));
    set(usesRows.tools, counts.tools ? t('usesToolsCount', { ready: counts.tools.ready, total: counts.tools.total }) : t('usesUnknown'));
  }

  function setStatus(kind, lines = []) {
    const list = lines.filter(Boolean);
    status.hidden = !list.length;
    status.className = ['hs-card-status', kind ? `is-${kind}` : ''].filter(Boolean).join(' ');
    status.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    status.replaceChildren(...list.map((text, index) => h('p', { class: index === 0 ? 'hs-card-status-title' : 'hs-card-status-line' },
      index === 0 && kind === 'error' ? kit.icon('error', { size: 13 }) : null, h('span', { text }))));
  }

  function setBanner(text) {
    banner.hidden = !text;
    banner.replaceChildren(...(text ? [kit.icon('warning', { size: 13 }), h('span', { text })] : []));
  }

  function primaryId() { return create ? 'create' : 'save'; }

  function syncPrimary() {
    if (!sheet) return;
    const errors = form.errors();
    let reason = '';
    if (readOnly()) reason = kit.readOnlyReason();
    else if (gone) reason = t('errorGoneShort');
    else if (!create && !form.isDirty()) reason = t('noChanges');
    const blocked = Boolean(reason) || Object.keys(errors).length > 0 || saving;
    sheet.setActionDisabled(primaryId(), blocked, reason);
  }

  function syncErrors() {
    const errors = form.errors();
    if (create) {
      const raw = form.current.name;
      const key = raw.trim() ? nameErrorKey(errors.name) : '';
      nameRow.setError(key ? t(key, { name: errors.name?.code === 'uppercase' ? errors.name.suggestion : clean(raw) }) : null);
    }
    descRow.setError(errors.description ? t('descriptionTooLong') : null);
  }

  function syncAll(opts = {}) {
    if (create) {
      if (titleInput.value !== form.current.title) titleInput.set(form.current.title);
      createNote.querySelector('.hs-card-note-text').textContent = t('createNote', { name: clean(form.current.name) || 'juniper' });
    }
    renderPictureRow(opts);
    renderPreviews();
    syncErrors();
    syncPrimary();
    dirtyRegistry.touch();
  }

  function fillInputs() {
    const c = form.current;
    titleInput.set(c.title);
    descInput.set(c.description);
    if (create) nameInput.set(c.name);
  }

  // ---------- input ----------
  nameInput.el.addEventListener('input', () => { form.set('name', nameInput.value); syncAll(); });
  titleInput.el.addEventListener('input', () => { form.set('title', titleInput.value); syncAll({ keepMono: true }); });
  descInput.el.addEventListener('input', () => { form.set('description', descInput.value); syncErrors(); syncPrimary(); dirtyRegistry.touch(); });
  initialsInput.el.addEventListener('input', () => {
    const cleaned = cleanInitials(initialsInput.value);
    if (cleaned !== initialsInput.value) initialsInput.set(cleaned);
    form.setPicture({ initials: cleaned });
    syncAll({ keepMono: true });
  });

  async function pickPictureItem(id) {
    if (id === 'face' || id === 'remove') form.setPicture({ choice: 'face' });
    else if (id === 'monogram') {
      form.setPicture({ choice: 'monogram' });
      initialsInput.set(form.current.picture.initials || '');
    } else if (id === 'choose') {
      const picked = await choosePicture();
      if (!picked) { picturePopup.set(popupValue()); return; }
    }
    syncAll();
    if (id === 'monogram') setTimeout(() => monoBlock.querySelector('[role="radio"][tabindex="0"]')?.focus?.({ preventScroll: true }), 60);
  }

  /** dialog.openFiles (one image, with its data). Dev builds answer no files. Returns true when a picture was taken. */
  async function choosePicture() {
    const native = globalThis.HSNative;
    if (!native || typeof native.call !== 'function') { pictureRow.setError(t('chooseUnavailable')); return false; }
    let files = [];
    try {
      files = await native.call('dialog.openFiles', { multiple: false, extensions: PICTURE_EXTENSIONS, includeData: true });
    } catch { files = []; }
    const file = Array.isArray(files) ? files[0] : null;
    if (!file) return false;
    if (Number(file.size) > PICTURE_LIMITS.maxBytes) { await acceptPicture({ tooLarge: true }); return false; }
    const bytes = typeof file.base64 === 'string' ? decodeBase64(file.base64) : null;
    if (!bytes) { pictureRow.setError(t('errorUnreadable')); return false; }
    const answer = await acceptPicture({ bytes, via: 'choose' });
    return answer.ok === true;
  }

  let pictureToken = 0;
  /** The picture pipeline for chosen, dropped or pasted bytes: refuse, decode, clean; then show it with the crop row. */
  async function acceptPicture({ bytes = null, tooLarge = false, via = 'drop' } = {}) {
    if (closed) return { ok: false, code: 'closed' };
    pictureRow.setError(null);
    if (tooLarge) { pictureRow.setError(t('errorTooLarge')); return { ok: false, code: 'too_large' }; }
    const checked = await normalisePicture(bytes);
    if (!checked.ok) { pictureRow.setError(t(pictureErrorKey(checked.code))); return { ok: false, code: checked.code }; }
    pictureToken += 1;
    const token = `p${pictureToken}`;
    preview = { canvas: null, width: 0, height: 0, src: checked.dataUrl };
    try {
      const bitmap = await globalThis.createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' });
      const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
      const canvas = globalThis.document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      try { bitmap.close?.(); } catch { /* closed */ }
      preview = { canvas, width: canvas.width, height: canvas.height, src: '' };
    } catch {
      preview = { canvas: null, width: 0, height: 0, src: checked.dataUrl };
    }
    form.setPicture({ choice: 'picture', image: { token, bytes, width: checked.width, height: checked.height }, crop: { ...DEFAULT_CROP } });
    drawCrop();
    syncAll();
    if (via !== 'choose') announce(t('dropAdded'));
    return { ok: true };
  }

  function announce(text) {
    summary.textContent = '';
    setTimeout(() => { if (!closed) summary.textContent = text; }, 30);
  }

  function drawCrop() {
    if (!preview.canvas) return;
    const crop = form.current.picture.crop;
    const rect = cropRect({ width: preview.width, height: preview.height }, crop);
    const context = cropCanvas.getContext('2d');
    context.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(preview.canvas, rect.x, rect.y, rect.side, rect.side, 0, 0, cropCanvas.width, cropCanvas.height);
    try { preview.src = cropCanvas.toDataURL('image/png'); } catch { /* keep the last */ }
  }

  function scheduleCrop() {
    if (previewFrame) return;
    previewFrame = requestAnimationFrame(() => { previewFrame = 0; drawCrop(); renderPreviews(); syncPrimary(); dirtyRegistry.touch(); });
  }

  function setCrop(partial) {
    form.setPicture({ crop: { ...form.current.picture.crop, ...partial } });
    zoomRange.value = String(form.current.picture.crop.zoom);
    scheduleCrop();
  }

  function nudgeZoom(delta) { setCrop({ zoom: form.current.picture.crop.zoom + delta }); }
  zoomRange.addEventListener('input', () => setCrop({ zoom: Number(zoomRange.value) }));

  let drag = null;
  cropCircle.addEventListener('pointerdown', (event) => {
    if (!preview.canvas) return;
    drag = { x: event.clientX, y: event.clientY, crop: { ...form.current.picture.crop } };
    try { cropCircle.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    event.preventDefault();
  });
  cropCircle.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const rect = cropRect({ width: preview.width, height: preview.height }, drag.crop);
    const slackX = (preview.width - rect.side) / 2;
    const slackY = (preview.height - rect.side) / 2;
    const perPx = rect.side / Math.max(1, cropCircle.clientWidth);
    const dx = (event.clientX - drag.x) * perPx;
    const dy = (event.clientY - drag.y) * perPx;
    setCrop({ panX: slackX > 0 ? drag.crop.panX - dx / slackX : 0, panY: slackY > 0 ? drag.crop.panY - dy / slackY : 0 });
  });
  const endDrag = () => { drag = null; };
  cropCircle.addEventListener('pointerup', endDrag);
  cropCircle.addEventListener('pointercancel', endDrag);
  cropCircle.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 0.25 : 0.08;
    const c = form.current.picture.crop;
    const moves = { ArrowLeft: { panX: c.panX - step }, ArrowRight: { panX: c.panX + step }, ArrowUp: { panY: c.panY - step }, ArrowDown: { panY: c.panY + step } };
    if (moves[event.key]) { event.preventDefault(); setCrop(moves[event.key]); }
    else if (event.key === '+' || event.key === '=') { event.preventDefault(); nudgeZoom(0.25); }
    else if (event.key === '-') { event.preventDefault(); nudgeZoom(-0.25); }
  });

  // Drop on the Seen as well (a page drop; the native drop arrives through dropPicture in W3), ⌘V with an image.
  seen.addEventListener('dragover', (event) => {
    if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
    event.preventDefault();
    seen.classList.add('is-drop-target');
  });
  seen.addEventListener('dragleave', () => seen.classList.remove('is-drop-target'));
  seen.addEventListener('drop', (event) => {
    const files = [...(event.dataTransfer?.files || [])];
    if (!files.length) return;
    event.preventDefault();
    seen.classList.remove('is-drop-target');
    void takeFile(files[0]);
  });
  async function takeFile(file) {
    if (!file || typeof file.arrayBuffer !== 'function') return { ok: false, code: 'empty' };
    if (Number(file.size) > PICTURE_LIMITS.maxBytes) return acceptPicture({ tooLarge: true });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const answer = await acceptPicture({ bytes, via: 'drop' });
    if (!answer.ok && answer.code === 'not_image') pictureRow.setError(t('dropRefused'));
    return answer;
  }

  // ---------- linked rows ----------
  async function openLinked(kind) {
    if (closed) return;
    if (form.isDirty() && !readOnly() && !gone) {
      const choice = await askSheet({
        title: t('saveFirstTitle', { name: knownName() }),
        actions: [
          { id: 'dontsave', label: t('dontSave'), kind: 'destructive' },
          { id: 'cancel', label: t('cancel'), kind: 'cancel' },
          { id: 'save', label: t('save'), kind: 'primary', isDefault: true },
        ],
      });
      if (!choice) return;
      if (choice === 'save') {
        sheet.setBusy('save', true);
        let ok = false;
        try { ok = await doSave(); } finally { if (!closed) sheet.setBusy('save', false); }
        if (!ok) return;
      }
    }
    outcome = { ...outcome, navigated: kind };
    closeSheet('navigate');
    try {
      const { router } = await import('../shell.mjs');
      if (kind === 'model' || kind === 'instructions') await router.go('agents', { tab: kind, params: { select: name } });
      else { hermes.scope.set(name); await router.go(kind === 'skills' ? 'skills' : 'tools'); }
    } catch (error) {
      console.warn('Capiz card: the page did not open', error?.message);
    }
  }

  function askSheet({ title, message = '', actions }) {
    const handle = kit.sheet({ title, body: message ? [h('p', { class: 'hs-k-confirm-message', text: message })] : [], size: 'small', role: 'alertdialog', actions });
    handle.el.classList.add('is-confirm');
    return handle.result;
  }

  // ---------- save (customise) ----------
  async function renderChanges(changes) {
    const out = { ...changes };
    const job = changes.picture;
    if (!job || job.kind === 'face') return { changes: out };
    if (job.kind === 'monogram') {
      const png = await renderMonogramPng({ hue: job.hue, mark: job.mark, initials: job.initials });
      if (!png.ok) return { error: pictureErrorKey(png.code) };
      out.picture = { kind: 'monogram', dataUrl: png.dataUrl, bytes: png.bytes, hue: job.hue, ...(job.mark ? { mark: job.mark } : {}), ...(job.initials ? { initials: job.initials } : {}) };
      return { changes: out };
    }
    const normalised = await normalisePicture(job.image.bytes, { crop: job.crop });
    if (!normalised.ok) return { error: pictureErrorKey(normalised.code) };
    out.picture = { kind: 'picture', dataUrl: normalised.dataUrl, bytes: normalised.bytes };
    return { changes: out };
  }

  function partsText(parts) {
    const words = parts.map((part) => t(part === 'title' ? 'partName' : part === 'description' ? 'partDescription' : 'partPicture'));
    return t('savedParts', { parts: fmt.list ? fmt.list(words) : words.join(', ') });
  }

  async function afterWrite() {
    assetCache.invalidate(form.agentId);
    emitTeamChanged('identity', form.agentId);
    refreshChatAgents();
  }

  /** Save; true when the card may close. */
  async function doSave() {
    if (closed || readOnly() || gone || saving || !form.isDirty() || Object.keys(form.errors()).length) return false;
    saving = true;
    setStatus('', []);
    try {
      await assetReady;
      const asked = form.changes();
      const rendered = await renderChanges(asked);
      if (rendered.error) { pictureRow.setError(t(rendered.error)); return false; }
      let res = await executeIdentitySave({ client, name: form.agentId, changes: rendered.changes, base });
      for (;;) {
        if (res.base) base = res.base;
        if (res.code !== 'conflict') break;
        if (res.saved?.picture) await afterWrite();
        const choice = await askSheet({
          title: t('conflictTitle', { name: knownName() }),
          message: t('conflictMessage'),
          actions: [{ id: 'theirs', label: t('useTheirs'), kind: 'secondary' }, { id: 'mine', label: t('saveMine'), kind: 'primary', isDefault: true }],
        });
        if (choice === 'theirs') { await useTheirs(); return false; }
        if (choice !== 'mine') return false; // Esc: back to the card, the changes are still here
        res = await executeIdentitySave({ client, name: form.agentId, changes: rendered.changes, base: res.conflict.base, pictureDone: res.saved?.picture === true });
      }
      const feedback = saveFeedback(res, asked);
      if (feedback.saved.length) await afterWrite();
      if (feedback.state === 'saved') { outcome = { ok: true, saved: form.agentId }; return true; }
      if (feedback.state === 'gone') { markGone(); return false; }
      if (feedback.saved.length) form.markSaved(feedback.saved);
      const lines = [t('errorNotSaved', { name: knownName() }), ...feedback.errorKeys.map((key) => t(key, { name: knownName() }))];
      if (feedback.state === 'unverified') setStatus('warn', [t('errorUnverified')]);
      else setStatus('error', feedback.saved.length ? [lines[0], partsText(feedback.saved), ...lines.slice(1)] : lines);
      if (feedback.failed.includes('picture') && res.errors?.some((e) => e.part === 'picture')) pictureRow.setError(t(pictureErrorKey(res.errors.find((e) => e.part === 'picture').code)));
      syncAll({ keepMono: true });
      return false;
    } catch (error) {
      if (!isAbort(error)) setStatus('error', [t('errorNotSaved', { name: knownName() }), String(error?.message || '')]);
      return false;
    } finally {
      saving = false;
      syncPrimary();
    }
  }

  async function useTheirs() {
    let fresh;
    try { fresh = await readRow(form.agentId); } catch (error) { setStatus('error', [t('errorRead')]); return; }
    if (!fresh.row) { markGone(); return; }
    await loadRow(fresh.row, { force: true });
    setStatus('', []);
  }

  function markGone() {
    gone = true;
    setBanner(t('errorGone', { name: knownName() }));
    syncPrimary();
  }

  // ---------- create ----------
  function setCreating(on) {
    for (const input of [nameInput, titleInput, descInput, initialsInput]) input.el.disabled = on;
    picturePopup.setDisabled(on);
    startPopup.setDisabled(on);
    skillsBuiltin.input.disabled = on;
    skillsNone.input.disabled = on;
    swatches?.setDisabled?.(on);
    glyphs?.setDisabled?.(on);
    activity.hidden = !on;
    clearInterval(elapsedTimer);
    if (on) {
      const started = Date.now();
      activityElapsed.textContent = '0:00';
      elapsedTimer = setInterval(() => {
        const s = Math.floor((Date.now() - started) / 1000);
        activityElapsed.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      }, 1000);
    }
  }

  async function waitServed(id, { attempts = 20, delayMs = 1000, onSlow = null } = {}) {
    const started = Date.now();
    for (let i = 0; i < attempts && !closed; i += 1) {
      try { await rediscoverStudioGateway({ reason: 'agent-card', force: true }); } catch { /* keep trying */ }
      if (hermes.profiles().includes(id)) return true;
      if (onSlow && Date.now() - started > SLOW_AFTER_MS) { onSlow(); onSlow = null; }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    return hermes.profiles().includes(id);
  }

  /** Create; true when the card may close. */
  async function doCreate() {
    if (closed || readOnly() || saving || Object.keys(form.errors()).length) return false;
    saving = true;
    setStatus('', []);
    const params = form.createRequest();
    const id = params.name;
    const label = form.shownName() || id;
    setCreating(true);
    activityPhase.textContent = t('creating', { name: label });
    try { activity.scrollIntoView({ block: 'nearest' }); } catch { /* not laid out */ }
    const slowTimer = setTimeout(() => { if (!closed) activityPhase.textContent = t('createSlow'); }, 30_000);
    try {
      try {
        await hermes.rpc('profiles.create', params, { timeoutMs: CREATE_TIMEOUT_MS });
      } catch (error) {
        if (isAbort(error)) return false;
        const refusal = createRefusal(error);
        if (refusal?.field === 'name') { setCreating(false); nameRow.setError(t(refusal.key, { name: id })); return false; }
        if (error?.kind === 'timeout') {
          activityPhase.textContent = t('createSlow');
          emitTeamChanged('roster', id);
          kit.toast({ kind: 'warning', title: t('createSlow') });
          outcome = { ok: false, slow: id };
          return true;
        }
        setCreating(false);
        const message = refusal?.message || String(error?.fullMessage || error?.message || '');
        setStatus('error', [Number(error?.code) === 5062 ? t('createPartial', { name: label }) : t('createFailed', { name: label }), message]);
        if (Number(error?.code) === 5062) emitTeamChanged('roster', id);
        return false;
      }
      activityPhase.textContent = t('createServing', { name: label });
      const served = await waitServed(id, { onSlow: () => { if (!closed) activityPhase.textContent = t('createSlow'); } });
      let identityNote = '';
      const wanted = form.createIdentityChanges();
      if (served && Object.keys(wanted).length) {
        activityPhase.textContent = t('createIdentity', { name: label });
        try {
          const fresh = await readRow(id);
          const rendered = await renderChanges(wanted);
          if (rendered.error || !fresh.row) identityNote = t('createdIdentityPartial');
          else {
            const res = await executeIdentitySave({ client, name: id, changes: rendered.changes, base: identityBaseOf(fresh.row) });
            if (!res.ok) identityNote = t('createdIdentityPartial');
          }
        } catch { identityNote = t('createdIdentityPartial'); }
      } else if (!served && Object.keys(wanted).length) identityNote = t('createdIdentityPartial');
      emitTeamChanged('roster', id);
      refreshChatAgents();
      kit.toast({
        kind: identityNote ? 'warning' : 'success',
        title: t('createdToast', { name: label }),
        detail: [served ? '' : t('createdNotServed'), identityNote].filter(Boolean).join(' '),
        action: { label: t('openDirectChat'), onClick: () => openDirect(id) },
      });
      outcome = { ok: true, created: id, served };
      return true;
    } finally {
      clearTimeout(slowTimer);
      saving = false;
      if (!closed) syncPrimary();
    }
  }

  async function openDirect(id) {
    try {
      const { router } = await import('../shell.mjs');
      await router.go('chat');
    } catch { /* the chat is the fallback anyway */ }
    const app = globalThis.__hsApp;
    if (typeof app?.openDirectChat === 'function') return app.openDirectChat(id);
    return app?.newChat?.({ profile: id });
  }

  // ---------- loading ----------
  async function loadRow(row, { force = false } = {}) {
    const identity = readIdentity(row);
    elsewhereRecord = pictureOf(row, { asset: identity.hasAvatar ? assetCache.peek(identity.id) || undefined : { found: false } });
    asset = identity.hasAvatar ? assetCache.peek(identity.id) : { found: false };
    form.refill(row, { asset: asset?.found !== undefined ? asset : null });
    base = identityBaseOf(row, { assetSize: asset?.found ? asset.size : undefined });
    preview = { canvas: null, width: 0, height: 0, src: '' };
    fillInputs();
    syncAll();
    if (identity.hasAvatar) {
      assetReady = assetCache.load(identity.id, { force: true }).then((entry) => {
        if (closed) return entry;
        asset = entry;
        elsewhereRecord = pictureOf(row, { asset: entry || undefined });
        base = identityBaseOf(row, { assetSize: entry?.found ? entry.size : undefined });
        if (entry?.found && form.current.picture.image?.existing) form.current.picture.image.src = entry.src;
        if (entry?.found && form.initial.picture.image?.existing) form.initial.picture.image = { ...form.initial.picture.image, src: entry.src };
        form.noteAsset(entry);
        syncAll();
        return entry;
      }, () => null);
    } else assetReady = Promise.resolve(null);
    void force;
  }

  async function loadDescribe() {
    const id = form.agentId;
    const [d, sk, ts] = await Promise.allSettled([
      hermes.rpc('profiles.describe', { name: id }),
      hermes.rest('/api/skills', { profile: id }),
      hermes.rest('/api/tools/toolsets', { profile: id }),
    ]);
    describe = d.status === 'fulfilled' ? d.value : null;
    skillsPayload = sk.status === 'fulfilled' ? sk.value : null;
    toolsPayload = ts.status === 'fulfilled' ? ts.value : null;
    if (!closed) renderUses();
  }

  // ---------- the sheet ----------
  function closeSheet(value = null) {
    if (closed || !sheet) return;
    sheet.close(value);
  }

  async function confirmDiscard() {
    if (!form.isDirty()) return true;
    return kit.confirm({
      title: create ? t('discardTitleCreate') : t('discardTitle', { name: knownName() }),
      confirmLabel: t('discard'),
      cancelLabel: t('keepEditing'),
      tone: 'destructive',
    });
  }

  async function requestClose() {
    if (closed || saving) return;
    if (await confirmDiscard()) closeSheet(null);
  }

  function isTop() {
    const wrap = sheet?.el?.parentElement;
    const layer = wrap?.parentElement;
    return Boolean(layer && layer.lastElementChild === wrap && !wrap.classList.contains('is-closing'));
  }

  function clickPrimary() {
    const button = sheet?.button(primaryId());
    if (button && !button.disabled) button.el.click();
  }

  // Registered before the sheet's own key handler (both on document, capture), so Esc asks first when the card holds
  // changes, ⌘Return saves from anywhere and ⌘O chooses a picture (DESIGN-3 §6.8).
  const onKeyFirst = (event) => {
    if (closed || !sheet || !isTop() || event.isComposing) return;
    if (globalThis.document.querySelector('.hs-k-pop, .hs-k-pal-layer')) return;
    if (event.key === 'Escape') {
      if (sheet.isBusy() || saving) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void requestClose();
    } else if (event.key === 'Enter' && event.metaKey && !event.altKey && !event.ctrlKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      clickPrimary();
    } else if ((event.key === 'o' || event.key === 'O') && event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!saving) void choosePicture();
    }
  };
  globalThis.document.addEventListener('keydown', onKeyFirst, true);
  cleanups.push(() => globalThis.document.removeEventListener('keydown', onKeyFirst, true));

  const actions = create
    ? [{ id: 'cancel', label: t('cancel'), kind: 'cancel' }, { id: 'create', label: t('createAgent'), kind: 'primary', disabled: true }]
    : [{ id: 'cancel', label: t('cancel'), kind: 'cancel' }, { id: 'save', label: t('save'), kind: 'primary', disabled: true, disabledReason: t('noChanges') }];
  sheet = kit.sheet({
    title: create ? t('titleCreate') : t('titleCustomise', { name }),
    subtitle: create ? t('subtitleCreate') : t('subtitleCustomise'),
    body: [body],
    size: 'large',
    actions,
    dismissible: false,
    onAction: (id) => {
      if (id === 'cancel') return form.isDirty() ? confirmDiscard() : true;
      if (id === 'save') return doSave();
      if (id === 'create') return doCreate();
      return true;
    },
    onDismiss: () => { outcome = { ...outcome, dismissed: true }; },
  });
  sheet.el.classList.add('hs-card-sheet');
  // The unsaved-changes registry (DESIGN-3 §10.1): "{Name}'s card", registered again once the shown name is known.
  let unregisterDirty = () => false;
  function registerDirty() {
    try {
      unregisterDirty = dirtyRegistry.register({
        id: `card.${create ? 'new' : name}`.slice(0, 64),
        label: create ? t('dirtyLabelCreate') : t('dirtyLabel', { name: knownName() }),
        where: t('dirtyWhere'),
        isDirty: () => !closed && form.isDirty(),
        focus: () => { if (!closed) (create ? nameInput.el : titleInput.el).focus({ preventScroll: false }); },
      });
    } catch { /* the registry is full: the card still asks before Esc or Cancel throw changes away */ }
  }
  registerDirty();
  cleanups.push(() => unregisterDirty());
  const head = sheet.el.querySelector('.hs-k-sheet-head');
  if (readOnly() && head) head.append(h('span', { class: 'hs-card-capsule' }, kit.capsule({ text: t('readOnlyCapsule'), tone: 'neutral' })));
  const scrim = sheet.el.parentElement?.querySelector('.hs-k-sheet-scrim');
  scrim?.addEventListener('click', () => { if (!sheet.isBusy() && !saving) void requestClose(); });
  sheet.el.addEventListener('paste', (event) => {
    const file = [...(event.clipboardData?.files || [])].find((item) => /^image\//.test(item.type || ''));
    if (!file || saving) return;
    event.preventDefault();
    void takeFile(file);
  });
  sheet.result.then((value) => {
    closed = true;
    clearTimeout(summaryTimer);
    clearInterval(elapsedTimer);
    if (previewFrame) cancelAnimationFrame(previewFrame);
    for (const fn of cleanups.splice(0)) { try { fn(); } catch { /* ignore */ } }
    for (const avatar of [avatarSidebar, avatarChat, avatarRoom]) avatar.dispose();
    resolveResult({ ...outcome, closedWith: value || 'cancel' });
  });
  void kit.loadTabStylesheet(new URL('./card.css', import.meta.url).href);

  // ---------- first fill ----------
  syncAll();
  (async () => {
    try {
      const listed = await readRow(name);
      if (closed) return;
      if (create) {
        const servedNow = hermes.profiles();
        form.existing = listed.rows.map((row) => profileIdOf(row)).filter(Boolean);
        for (const row of listed.rows) {
          const id = profileIdOf(row);
          if (id && (!servedNow.length || servedNow.includes(id))) servedChoices.push(id);
        }
        startPopup.setItems([{ id: 'blank', title: t('startBlank') }, ...(servedChoices.length ? [{ separator: true }] : []), ...servedChoices.map((id) => ({ id: `copy:${id}`, title: t('startCopy', { agent: id }) }))]);
        syncAll();
      } else if (!listed.row) {
        markGone();
      } else {
        await loadRow(listed.row);
        sheet.setTitle(t('titleCustomise', { name: shown() }));
        registerDirty();
        void loadDescribe();
      }
    } catch (error) {
      if (!closed && !isAbort(error)) setStatus('error', [t('errorRead')]);
    }
    if (!closed && focus === 'description') setTimeout(() => descInput.el.focus({ preventScroll: true }), 40);
    if (!closed && focus === 'picture') setTimeout(() => picturePopup.el.focus({ preventScroll: true }), 40);
  })();

  return {
    result,
    bringForward() { (titleInput.el.isConnected ? titleInput.el : sheet.el).focus?.({ preventScroll: true }); },
    acceptPicture,
    debug() {
      const c = form.current;
      return {
        mode: form.mode,
        agent: form.agentId,
        dirty: form.isDirty(),
        gone,
        saving,
        readOnly: readOnly(),
        title: cleanTitle(c.title),
        description: clean(c.description).length,
        picture: { choice: c.picture.choice, hue: c.picture.hue, mark: c.picture.mark, initials: c.picture.initials, reason: c.picture.reason || null, crop: c.picture.crop, image: Boolean(c.picture.image) },
        changes: Object.keys(form.changes()),
        errors: Object.keys(form.errors()),
        primaryDisabled: Boolean(sheet?.button(primaryId())?.disabled),
        status: status.hidden ? '' : status.textContent,
        banner: banner.hidden ? '' : banner.textContent,
        uses: Object.fromEntries(Object.entries(usesRows).map(([key, handle]) => [key, handle.el.querySelector('.hs-k-row-meta')?.textContent || ''])),
        base,
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Registration (window.__hsTeam, the customise-agent command), only in a page

function teamObject() {
  const existing = globalThis.__hsTeam;
  if (existing && typeof existing === 'object' && Object.isExtensible(existing)) return existing;
  const next = Object.assign({}, existing && typeof existing === 'object' ? existing : {});
  try { Object.defineProperty(globalThis, '__hsTeam', { value: next, configurable: true, enumerable: false, writable: false }); } catch { return null; }
  return next;
}

function register(enabled) {
  const team = teamObject();
  if (!team) return;
  team.pictureOf = pictureOf;
  if (enabled) {
    team.openAgentCard = openAgentCard;
    team.dropPicture = dropPicture;
    team.agentCardState = cardState;
  } else {
    delete team.openAgentCard;
    delete team.dropPicture;
    delete team.agentCardState;
  }
  try { globalThis.dispatchEvent?.(new CustomEvent('hs:team-module', { detail: { module: 'agent-card', enabled } })); } catch { /* no window */ }
}

let flagStored;
function flagEnabled() { return cardFlagOn({ stored: flagStored }); }

if (globalThis.document && globalThis.window) {
  register(flagEnabled());
  void Promise.resolve()
    .then(() => studioStore.get(CARD_FLAG_KEY))
    .then((value) => { flagStored = typeof value === 'boolean' ? value : undefined; register(flagEnabled()); }, () => {});
  try {
    globalThis.chrome?.storage?.onChanged?.addListener?.((changes, area) => {
      if (area && area !== 'local') return;
      const key = `hs.studio.${CARD_FLAG_KEY}`;
      if (!changes || !Object.prototype.hasOwnProperty.call(changes, key)) return;
      const next = changes[key]?.newValue;
      flagStored = typeof next === 'boolean' ? next : undefined;
      register(flagEnabled());
    });
  } catch { /* the flag is read once per launch */ }
  onStudioCommand('customise-agent', () => {
    if (!flagEnabled()) return;
    let profile = '';
    try { profile = clean(globalThis.__hsApp?.getState?.()?.profile); } catch { profile = ''; }
    if (profile) void openAgentCard(profile);
  });
}
