// Capiz, Stage 3 (R1 s3-rooms): the New room and Room settings sheets (DESIGN-3 §5.9, §5.10).
//
// New room (kit sheet, medium): "Who's in it" as 56 px picture toggles (checkboxes; 2 to 6 agents, "{k} of 6"), a Name
// that follows the picks until the user edits it ("Bumble and Desk", "Bumble, Desk and Juniper", "Bumble, Desk and
// 2 more"; ≤ 64), the note that members are fixed, and [Cancel] [Create room]. Create room → "Creating…" →
// `__hsApp.createRoom({members, name})` (chat-core makes the room and opens it). A refusal shows an inline card above
// the footer ("Hermes didn't create the room", Hermes' message, [Try again]); "This needs a newer Hermes." when
// chat-core says rooms are not available.
//
// Room settings (kit sheet, small): Name, Picture (Mosaic of the agents · Choose a picture… · Make one with Hermes… ·
// Remove picture), the agents (read only), [Cancel] [Save] → `__hsApp.updateRoom(id, {name, picture})`. "Delete room…"
// appears only when chat-core offers `deleteRoom` (Hermes advertises groups.disband) and asks first.
//
// `window.__hsTeam.openNewRoom({members?})`, `__hsTeam.openRoomSettings(id)` and the native command `new-room`
// (File › New Room…, ⌥⌘N). Writes need a real input (room-bar.mjs `takeIntent`) and are off under the read-only test
// ("Read-only test: changes are turned off."). Pictures are decoded in WebKit's content process, re-encoded and kept
// small (chat-core keeps a room picture as a raster data URL ≤ 24,000 characters). Text only (kit.h `text`).

import * as kit from '../kit.mjs';
import { IS_CAPIZ, onStudioCommand } from '../../lib/studio-native.mjs';
import { autoRoomName, cleanRoomName, ROOM_LIMITS, PROFILE_ID_RE } from '../../lib/team-model.mjs';
import { stripInvisibles } from '../../lib/text-safety.mjs';
import { normalisePicture } from './picture.mjs';
import { rs, currentRoomState, refreshRoomState, installRoomState, isRoomPicture, takeIntent } from './room-bar.mjs';
import {
  callHook, appHooks, ensureStyles, isReadOnly, registerTeam, showToast, modalDialogOpen, directChatsOn,
  loadDirectChatsFlag,
} from './shelf.mjs';

// ---------------------------------------------------------------------------------------------------------------
// Model (pure)

export const ROOM_MIN = ROOM_LIMITS.min;
export const ROOM_MAX = ROOM_LIMITS.max;
export const ROOM_NAME_MAX = ROOM_LIMITS.nameMax;
const ROOM_PICTURE_MAX = 24_000;

/** The automatic name's phrasing from the strings file. */
export function roomWords() {
  return {
    two: (a, b) => rs('autoTwo', { a, b }),
    three: (a, b, c) => rs('autoThree', { a, b, c }),
    more: (a, b, count) => rs('autoMore', { a, b, count }),
  };
}

/** Valid, unique agent ids in picking order, at most `max`. */
export function cleanPicks(picked = [], { allowed = null, max = ROOM_MAX } = {}) {
  const allow = allowed ? new Set(allowed) : null;
  const out = [];
  for (const raw of Array.isArray(picked) ? picked.slice(0, 64) : []) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!PROFILE_ID_RE.test(id) || out.includes(id) || (allow && !allow.has(id))) continue;
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

/** Toggle one agent: on (when fewer than 6 are picked) or off. → a new list. */
export function togglePick(picked = [], id = '', { allowed = null, max = ROOM_MAX } = {}) {
  const list = cleanPicks(picked, { allowed, max });
  if (!PROFILE_ID_RE.test(String(id)) || (allowed && !new Set(allowed).has(id))) return list;
  if (list.includes(id)) return list.filter((entry) => entry !== id);
  return list.length >= max ? list : [...list, id];
}

/**
 * The New room sheet's model (pure). agents: the team's agent views (served ones are offered). → options (each with
 * checked / disabled and the reason), the picks, "{k} of 6", the automatic name, the name to send, whether Create room
 * can run and why not.
 */
export function newRoomModel({
  agents = [], picked = [], name = '', nameEdited = false, readOnly = false, supported = true, creating = false,
} = {}) {
  const offered = (Array.isArray(agents) ? agents : []).filter((agent) => agent && PROFILE_ID_RE.test(agent.id) && agent.state?.available !== false);
  const ids = offered.map((agent) => agent.id);
  const picks = cleanPicks(picked, { allowed: ids });
  const count = picks.length;
  const atMax = count >= ROOM_MAX;
  const byId = new Map(offered.map((agent) => [agent.id, agent]));
  const autoName = autoRoomName(picks.map((id) => byId.get(id)?.title || id), { words: roomWords(), max: ROOM_NAME_MAX });
  const typed = cleanRoomName(typeof name === 'string' ? name : '');
  const shownName = nameEdited && typed ? typed : autoName;
  let createReason = '';
  if (readOnly) createReason = kit.readOnlyReason();
  else if (!supported) createReason = rs('needsNewer');
  else if (count < ROOM_MIN) createReason = rs('pickTwo');
  else if (!shownName) createReason = rs('nameRequired');
  return {
    options: offered.map((agent) => {
      const checked = picks.includes(agent.id);
      const disabled = !checked && atMax;
      return { id: agent.id, title: agent.title, label: agent.label || agent.title, picture: agent.picture, checked, disabled, reason: disabled ? rs('maxSix') : '' };
    }),
    picks,
    count,
    countText: rs('pickCount', { count }),
    atMax,
    autoName,
    name: shownName,
    notEnough: offered.length < ROOM_MIN,
    supported: Boolean(supported),
    canCreate: !createReason && !creating,
    createReason,
    hint: count < ROOM_MIN ? rs('pickTwo') : (atMax ? rs('maxSix') : ''),
  };
}

/** A room name the user typed, as the field may hold it: cleaned and cut to 64 (graphemes). */
export function typedRoomName(value) {
  return cleanRoomName(typeof value === 'string' ? value : '');
}

/** Hermes' message for an inline error: invisible characters out, one line, ≤ 240 characters (text only). */
export function errorMessage(error) {
  const text = stripInvisibles(String(error?.message || '')).replace(/\s+/g, ' ').trim();
  return text.length > 240 ? `${text.slice(0, 239)}…` : text;
}

/**
 * The Room settings sheet's model (pure). picture: the pending picture ({src} | null); original: the room's.
 */
export function settingsModel({ room = null, name = '', picture = null, readOnly = false, canDelete = false, saving = false } = {}) {
  if (!room) return null;
  const shownName = typedRoomName(name);
  const src = picture?.src || '';
  const originalSrc = room.picture?.src || '';
  const pictureChanged = src !== originalSrc;
  const nameChanged = shownName !== room.name;
  const dirty = pictureChanged || nameChanged;
  let saveReason = '';
  if (readOnly) saveReason = kit.readOnlyReason();
  else if (!shownName) saveReason = rs('nameRequired');
  return {
    id: room.id,
    name: shownName,
    dirty,
    pictureChanged,
    nameChanged,
    picture: src ? { src } : null,
    pictureChoice: src ? 'own' : 'mosaic',
    members: room.memberViews.map((member) => ({ id: member.id, title: member.title, label: member.label || member.title, picture: member.picture })),
    canSave: !saveReason && dirty && !saving,
    saveReason,
    canDelete: Boolean(canDelete),
    deleteEnabled: Boolean(canDelete) && !readOnly,
    readOnly: Boolean(readOnly),
  };
}

/** The Picture menu (pure). */
export function pictureMenuItems(model, { canGenerate = false } = {}) {
  if (!model) return [];
  const items = [
    { id: 'mosaic', title: rs('pictureMosaic'), checked: model.pictureChoice === 'mosaic' },
    { id: 'choose', title: rs('pictureChoose') },
  ];
  if (canGenerate) {
    items.push({ id: 'generate', title: rs('pictureGenerate'), subtitle: rs('pictureGenerateNote'), enabled: !model.readOnly, disabledReason: model.readOnly ? kit.readOnlyReason() : '' });
  }
  if (model.picture) {
    items.push({ separator: true });
    items.push({ id: 'remove', title: rs('pictureRemove') });
  }
  return items;
}

/** updateRoom's changes (pure): only what changed; picture null removes it. */
export function settingsChanges(model) {
  if (!model) return {};
  const changes = {};
  if (model.nameChanged) changes.name = model.name;
  if (model.pictureChanged) changes.picture = model.picture ? model.picture.src : null;
  return changes;
}

// ---------------------------------------------------------------------------------------------------------------
// Room pictures (DOM): chosen or made pictures go through F2's normaliser (magic bytes, caps, decode in WebKit's
// content process, re-encode), then down to a small JPEG that fits chat-core's 24,000-character limit.

function decodeDataUrl(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const binary = globalThis.atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Bytes of a picture (any format F2 accepts) → { ok, src } | { ok:false, code }. */
export async function roomPictureFromBytes(bytes) {
  const checked = await normalisePicture(bytes);
  if (!checked?.ok) return { ok: false, code: checked?.code || 'decode_failed' };
  let bitmap = null;
  try {
    const data = checked.data instanceof Uint8Array ? checked.data : decodeDataUrl(checked.dataUrl);
    bitmap = await globalThis.createImageBitmap(new Blob([data], { type: checked.mime || 'image/png' }));
    for (const side of [192, 160, 128, 96, 72]) {
      const canvas = globalThis.document.createElement('canvas');
      canvas.width = side;
      canvas.height = side;
      const context = canvas.getContext('2d');
      if (!context) return { ok: false, code: 'unavailable' };
      context.fillStyle = '#808080'; // JPEG has no transparency: a neutral ground under clear pixels
      context.fillRect(0, 0, side, side);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, side, side);
      for (const quality of [0.86, 0.74, 0.6]) {
        const src = canvas.toDataURL('image/jpeg', quality);
        if (src.length <= ROOM_PICTURE_MAX && isRoomPicture(src)) return { ok: true, src };
      }
    }
    return { ok: false, code: 'too_large' };
  } catch {
    return { ok: false, code: 'decode_failed' };
  } finally {
    try { bitmap?.close?.(); } catch { /* closed */ }
  }
}

/** A data URL (e.g. one Hermes made) → the same small room picture. */
export async function roomPictureFromDataUrl(dataUrl) {
  const text = typeof dataUrl === 'string' ? dataUrl.trim() : '';
  if (!/^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(text) || text.length > 12_000_000) return { ok: false, code: 'decode_failed' };
  try { return await roomPictureFromBytes(decodeDataUrl(text)); } catch { return { ok: false, code: 'decode_failed' }; }
}

// ---------------------------------------------------------------------------------------------------------------
// Sheets (DOM, Capiz only)

const PICTURE_EXTENSIONS = Object.freeze(['png', 'jpg', 'jpeg', 'heic', 'webp', 'gif']);
const sheets = { newRoom: null, settings: null };

async function freshTeam() {
  const snap = await refreshRoomState();
  return snap?.team || null;
}

function roomsSupported() {
  // Optional chat-core hook (not in the frozen contract): { create: false } when neither hosted rooms nor the
  // client-run fallback can make one ("This needs a newer Hermes.").
  try {
    const caps = appHooks()?.roomCapabilities?.();
    if (caps && typeof caps === 'object' && caps.create === false) return false;
  } catch { /* no hook: chat-core decides at create */ }
  return typeof appHooks()?.createRoom === 'function';
}

function pickToggle(option) {
  const avatar = kit.agentAvatar({ picture: option.picture, size: 44, label: option.label, seed: option.id });
  avatar.el.removeAttribute('role');
  avatar.el.removeAttribute('aria-label');
  avatar.el.setAttribute('aria-hidden', 'true');
  return kit.h('button', {
    class: ['hs-rs-pick', option.checked && 'is-on', option.disabled && 'is-disabled'],
    type: 'button',
    role: 'checkbox',
    dataset: { profile: option.id },
    attrs: {
      'aria-checked': String(option.checked),
      'aria-disabled': option.disabled ? 'true' : null,
      'aria-label': option.label,
      'aria-description': option.reason || null,
      title: option.reason || option.label,
    },
  }, kit.h('span', { class: 'hs-rs-pick-disc' }, avatar.el, kit.h('span', { class: 'hs-rs-pick-check', attrs: { 'aria-hidden': 'true' } }, kit.icon('check', { size: 11 }))),
  kit.h('span', { class: 'hs-rs-pick-name', text: option.title, attrs: { dir: 'auto', 'aria-hidden': 'true' } }));
}

/** `__hsTeam.openNewRoom({members?})` → 'open' | 'already' | 'blocked' | 'off'. */
export async function openNewRoom(options = {}) {
  if (!IS_CAPIZ || !globalThis.document) return 'off';
  await loadDirectChatsFlag();
  if (!directChatsOn()) return 'off';
  if (sheets.newRoom) { sheets.newRoom.focus(); return 'already'; }
  if (modalDialogOpen()) return 'blocked';
  ensureStyles('../kit.css', './rooms.css');
  const team = await freshTeam();
  if (sheets.newRoom) { sheets.newRoom.focus(); return 'already'; }
  const state = {
    agents: team?.agents || [],
    picked: Array.isArray(options?.members) ? options.members : [],
    name: '',
    nameEdited: false,
    creating: false,
    error: null,
    roving: '',
  };
  const supported = roomsSupported();
  const picks = kit.h('div', { class: 'hs-rs-picks', role: 'group', attrs: { 'aria-labelledby': 'hsNewRoomWho' } });
  const count = kit.h('span', { class: 'hs-rs-count', attrs: { 'aria-live': 'polite' } });
  const hint = kit.h('p', { class: 'hs-rs-hint', attrs: { 'aria-live': 'polite' } });
  const nameInput = kit.textInput({ value: '' });
  nameInput.el.maxLength = ROOM_NAME_MAX * 2; // graphemes are cut to 64 on use; this only bounds typing
  nameInput.el.classList.add('hs-rs-name');
  const nameField = kit.field({ label: rs('nameLabel'), help: rs('nameHelp'), control: nameInput });
  const errorSlot = kit.h('div', { class: 'hs-rs-error', hidden: true, attrs: { 'aria-live': 'assertive' } });
  const notEnough = kit.h('p', { class: 'hs-rs-empty', text: rs('notEnoughAgents'), hidden: true });
  const body = kit.h('div', { class: 'hs-rs-new' },
    kit.h('div', { class: 'hs-rs-who-head' }, kit.h('h3', { class: 'hs-rs-heading', id: 'hsNewRoomWho', text: rs('whoHeading') }), count),
    notEnough, picks, hint, nameField.el,
    kit.infoCallout({ tone: 'info', text: rs('fixedNote') }),
    errorSlot);

  let handle = null;
  const model = () => newRoomModel({ ...state, readOnly: isReadOnly(), supported });

  function paint({ keepFocus = true } = {}) {
    const m = model();
    const focused = keepFocus && picks.contains(globalThis.document.activeElement) ? globalThis.document.activeElement?.dataset?.profile : '';
    picks.replaceChildren(...m.options.map(pickToggle));
    // One Tab stop for the picks (roving tabindex; ←/→/↑/↓, Home/End move, Space or Return toggles), so Tab reaches
    // the Name field next and Return there creates the room.
    const all = [...picks.querySelectorAll('.hs-rs-pick')];
    const keep = all.find((node) => node.dataset.profile === (focused || state.roving)) || all[0];
    for (const node of all) node.tabIndex = node === keep ? 0 : -1;
    if (focused) keep?.focus({ preventScroll: true });
    count.textContent = m.countText;
    hint.textContent = m.options.length >= ROOM_MIN ? m.hint : '';
    notEnough.hidden = !m.notEnough;
    // The name follows the picks until the user types in the field; an emptied field sends the automatic name.
    if (!state.nameEdited && nameInput.el.value !== m.autoName) nameInput.el.value = m.autoName;
    nameInput.el.placeholder = m.autoName;
    handle?.setActionDisabled('create', !m.canCreate, m.createReason);
    return m;
  }

  function showError(error) {
    state.error = error;
    if (!error) { errorSlot.hidden = true; errorSlot.replaceChildren(); return; }
    const unsupported = error.code === 'unsupported';
    const readOnly = error.code === 'read_only';
    const card = kit.infoCallout({
      tone: unsupported || readOnly ? 'warn' : 'danger',
      title: unsupported ? rs('needsNewer') : rs('createFailed'),
      text: readOnly ? kit.readOnlyReason() : (unsupported ? '' : (errorMessage(error) || rs('createFailedDetail'))),
      action: unsupported || readOnly ? null : { label: rs('tryAgainButton'), kind: 'secondary', onClick: () => handle?.button('create')?.el.click() },
    });
    errorSlot.replaceChildren(card);
    errorSlot.hidden = false;
  }

  async function create() {
    const m = model();
    if (!m.canCreate || state.creating || isReadOnly()) return false;
    if (!takeIntent(handle?.el)) return false; // one real click or Return in this sheet per create; never a script or timer
    state.creating = true;
    showError(null);
    handle?.setActionLabel('create', rs('creating'));
    try {
      const { called, result } = callHook('createRoom', { members: m.picks, name: m.name });
      if (!called) throw Object.assign(new Error(rs('needsNewer')), { code: 'unsupported' });
      const answer = await result;
      if (!answer || typeof answer !== 'object' || typeof answer.id !== 'string') throw new Error('');
      void refreshRoomState();
      return true;
    } catch (error) {
      showError(error && typeof error === 'object' ? error : new Error(''));
      return false;
    } finally {
      state.creating = false;
      handle?.setActionLabel('create', rs('create'));
      paint();
    }
  }

  picks.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('.hs-rs-pick') : null;
    if (!button || button.getAttribute('aria-disabled') === 'true' || state.creating) return;
    state.roving = button.dataset.profile;
    state.picked = togglePick(state.picked, button.dataset.profile, { allowed: model().options.map((o) => o.id) });
    paint();
    handle?.touchDirty?.();
  });
  picks.addEventListener('keydown', (event) => {
    const button = event.target instanceof Element ? event.target.closest('.hs-rs-pick') : null;
    if (!button || event.metaKey || event.ctrlKey || event.altKey) return;
    const all = [...picks.querySelectorAll('.hs-rs-pick')];
    const index = all.indexOf(button);
    let next = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = all[Math.min(all.length - 1, index + 1)];
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = all[Math.max(0, index - 1)];
    else if (event.key === 'Home') next = all[0];
    else if (event.key === 'End') next = all[all.length - 1];
    else if ((event.key === ' ' || event.key === 'Enter') && event.repeat) { event.preventDefault(); return; }
    if (next && next !== button) {
      event.preventDefault();
      for (const node of all) node.tabIndex = node === next ? 0 : -1;
      state.roving = next.dataset.profile;
      next.focus({ preventScroll: true });
    }
  });
  nameInput.el.addEventListener('input', () => {
    const value = nameInput.el.value;
    state.name = value;
    state.nameEdited = true;
    paint({ keepFocus: false });
  });

  const m0 = model();
  handle = kit.sheet({
    title: rs('newTitle'),
    subtitle: rs('newSubtitle'),
    size: 'medium',
    body,
    actions: [
      { id: 'cancel', label: rs('cancel'), kind: 'cancel' },
      { id: 'create', label: rs('create'), kind: 'primary', disabled: !m0.canCreate, disabledReason: m0.createReason },
    ],
    onAction: (id) => (id === 'create' ? create() : undefined),
    isDirty: () => state.picked.length > 0 || state.nameEdited,
    dirtyLabel: rs('unsavedNew'),
    dirtyWhere: rs('unsavedWhere'),
  });
  handle.el.classList.add('hs-rs-sheet', 'is-new-room');
  sheets.newRoom = {
    focus: () => (picks.querySelector('.hs-rs-pick') || handle.el)?.focus?.({ preventScroll: true }),
    handle,
  };
  paint({ keepFocus: false });
  // The first toggle takes focus (kit focuses the first text field; the picks come first here).
  setTimeout(() => { if (sheets.newRoom?.handle === handle) picks.querySelector('.hs-rs-pick')?.focus({ preventScroll: true }); }, 40);
  void handle.result.then(() => { if (sheets.newRoom?.handle === handle) sheets.newRoom = null; });
  return 'open';
}

async function choosePictureBytes() {
  const native = globalThis.HSNative;
  if (!native || typeof native.call !== 'function') return null;
  let files = [];
  try {
    files = await native.call('dialog.openFiles', { multiple: false, extensions: PICTURE_EXTENSIONS, includeData: true });
  } catch { files = []; }
  const file = Array.isArray(files) ? files[0] : null;
  if (!file || typeof file.base64 !== 'string') return null;
  if (file.base64.length > 36_000_000) return { tooLarge: true };
  try {
    const binary = globalThis.atob(file.base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return { bytes };
  } catch {
    return null;
  }
}

/** `__hsTeam.openRoomSettings(id)` → 'open' | 'already' | 'blocked' | 'off' | 'missing'. */
export async function openRoomSettings(id) {
  if (!IS_CAPIZ || !globalThis.document) return 'off';
  await loadDirectChatsFlag();
  if (!directChatsOn()) return 'off';
  const roomId = typeof id === 'string' ? id.trim() : '';
  if (sheets.settings) { sheets.settings.focus(); return 'already'; }
  if (modalDialogOpen()) return 'blocked';
  ensureStyles('../kit.css', './rooms.css');
  const team = await freshTeam();
  const room = team?.rooms.find((entry) => entry.id === roomId) || null;
  if (!room) {
    showToast({ kind: 'warning', title: rs('roomGone') });
    return 'missing';
  }
  if (sheets.settings) { sheets.settings.focus(); return 'already'; }
  const canDelete = typeof appHooks()?.deleteRoom === 'function';
  const canGenerate = typeof appHooks()?.generateRoomPicture === 'function';
  const state = { name: room.name, picture: room.picture ? { src: room.picture.src } : null, saving: false, busyPicture: false };
  const model = () => settingsModel({ room, name: state.name, picture: state.picture, readOnly: isReadOnly(), canDelete, saving: state.saving });

  const preview = kit.h('span', { class: 'hs-rs-preview' });
  const pictureButton = kit.h('button', { class: 'hs-rs-picture-btn hs-k-btn is-secondary is-regular', type: 'button', attrs: { 'aria-haspopup': 'menu' } });
  const pictureNote = kit.h('p', { class: 'hs-rs-picture-note', attrs: { 'aria-live': 'polite' } });
  const nameInput = kit.textInput({ value: room.name });
  nameInput.el.maxLength = ROOM_NAME_MAX * 2;
  nameInput.el.classList.add('hs-rs-name');
  const nameField = kit.field({ label: rs('nameLabel'), control: nameInput });
  const membersList = kit.h('ul', { class: 'hs-rs-members', attrs: { 'aria-labelledby': 'hsRoomSettingsMembers' } });
  const errorLine = kit.h('p', { class: 'hs-rs-save-error', hidden: true, role: 'alert' });
  const body = kit.h('div', { class: 'hs-rs-settings' },
    nameField.el,
    kit.h('div', { class: 'hs-rs-picture' }, kit.h('span', { class: 'hs-rs-label', text: rs('pictureLabel') }), kit.h('div', { class: 'hs-rs-picture-row' }, preview, pictureButton), pictureNote),
    kit.h('section', { class: 'hs-rs-members-block' }, kit.h('h3', { class: 'hs-rs-heading', id: 'hsRoomSettingsMembers', text: rs('membersHeading') }), membersList),
    errorLine);

  let handle = null;
  function paint() {
    const m = model();
    const tile = kit.roomTile({ members: m.members.map((member) => ({ picture: member.picture, label: member.title, seed: member.id })), picture: m.picture, size: 44, label: m.name || room.name });
    tile.el.setAttribute('aria-hidden', 'true');
    preview.replaceChildren(tile.el);
    const choice = m.pictureChoice === 'own' ? rs('pictureOwn') : rs('pictureMosaic');
    pictureButton.replaceChildren(kit.icon('image', { size: 13 }), kit.h('span', { class: 'hs-k-btn-label', text: choice }), kit.icon('chevron-down', { size: 10 }));
    pictureButton.setAttribute('aria-label', rs('pictureButtonAria', { choice }));
    pictureButton.disabled = state.busyPicture || state.saving;
    membersList.replaceChildren(...m.members.map((member) => {
      const avatar = kit.agentAvatar({ picture: member.picture, size: 20, label: member.label, seed: member.id });
      avatar.el.setAttribute('aria-hidden', 'true');
      avatar.el.removeAttribute('role');
      avatar.el.removeAttribute('aria-label');
      return kit.h('li', { class: 'hs-rs-member' }, avatar.el, kit.h('span', { text: member.label, attrs: { dir: 'auto' } }));
    }));
    nameInput.setDisabled(state.saving);
    handle?.setActionDisabled('save', !m.canSave, m.saveReason);
    if (m.canDelete) handle?.setActionDisabled('delete', !m.deleteEnabled, m.deleteEnabled ? '' : kit.readOnlyReason());
    return m;
  }

  function setPictureNote(text) { pictureNote.textContent = text || ''; }

  async function takePicture(result) {
    if (!result) return;
    if (result.tooLarge) { setPictureNote(rs('pictureTooLarge')); return; }
    state.busyPicture = true;
    paint();
    try {
      const made = result.bytes ? await roomPictureFromBytes(result.bytes) : await roomPictureFromDataUrl(result.dataUrl);
      if (!made.ok) { setPictureNote(made.code === 'too_large' ? rs('pictureTooLarge') : rs('pictureUnreadable')); return; }
      state.picture = { src: made.src };
      setPictureNote('');
      handle?.touchDirty?.();
    } finally {
      state.busyPicture = false;
      paint();
    }
  }

  async function generate() {
    if (isReadOnly() || !canGenerate) return;
    setPictureNote(rs('pictureGenerating'));
    state.busyPicture = true;
    paint();
    let dataUrl = '';
    try {
      const { called, result } = callHook('generateRoomPicture', room.id);
      dataUrl = called ? await result : '';
    } catch { dataUrl = ''; }
    state.busyPicture = false;
    if (typeof dataUrl !== 'string' || !dataUrl) { setPictureNote(rs('pictureGenerateFailed')); paint(); return; }
    await takePicture({ dataUrl });
  }

  pictureButton.addEventListener('click', async () => {
    if (state.busyPicture || state.saving) return;
    const choice = await kit.showMenu(pictureMenuItems(model(), { canGenerate }), pictureButton);
    if (choice === 'mosaic' || choice === 'remove') { state.picture = null; setPictureNote(''); paint(); handle?.touchDirty?.(); }
    else if (choice === 'choose') await takePicture(await choosePictureBytes());
    else if (choice === 'generate') await generate();
  });
  nameInput.el.addEventListener('input', () => { state.name = nameInput.el.value; errorLine.hidden = true; paint(); });

  async function save() {
    const m = model();
    if (!m.canSave || state.saving || isReadOnly()) return false;
    if (!takeIntent(handle?.el)) return false; // a real click or Return in this sheet
    state.saving = true;
    errorLine.hidden = true;
    paint();
    let ok = false;
    try {
      const { called, result } = callHook('updateRoom', room.id, settingsChanges(m));
      ok = called && (await result) === true;
    } catch { ok = false; }
    state.saving = false;
    if (!ok) {
      errorLine.textContent = rs('saveFailed');
      errorLine.hidden = false;
      paint();
      return false;
    }
    void refreshRoomState();
    return true;
  }

  // Delete room… closes this sheet first and then asks: a kit confirm stacked on a kit sheet fights it for focus (each
  // sheet's focus hold pulls focus back), so the confirm's Delete button could not be reached from the keyboard.
  async function remove() {
    if (!canDelete || isReadOnly()) return false;
    const confirmed = await kit.confirm({
      title: rs('deleteTitle', { room: room.name }),
      message: rs('deleteMessage'),
      confirmLabel: rs('deleteConfirm'),
      tone: 'destructive',
    });
    if (!confirmed || isReadOnly()) return false;
    // The confirm's own click or Return: an input inside the sheet layer (the confirm sits there above this sheet),
    // never one in the composer or elsewhere.
    if (!takeIntent(globalThis.document.getElementById('hsSheetLayer'))) return false;
    let ok = false;
    try {
      const { called, result } = callHook('deleteRoom', room.id);
      ok = called && (await result) !== false;
    } catch { ok = false; }
    if (!ok) { showToast({ kind: 'warning', title: rs('deleteFailed') }); return false; }
    void refreshRoomState();
    return true;
  }

  const m0 = model();
  const actions = [];
  if (canDelete) actions.push({ id: 'delete', label: rs('deleteRoom'), kind: 'destructive', disabled: !m0.deleteEnabled, disabledReason: m0.deleteEnabled ? '' : kit.readOnlyReason() });
  actions.push({ id: 'cancel', label: rs('cancel'), kind: 'cancel' });
  actions.push({ id: 'save', label: rs('save'), kind: 'primary', disabled: !m0.canSave, disabledReason: m0.saveReason });
  handle = kit.sheet({
    title: rs('settingsTitle'),
    subtitle: room.name,
    size: 'small',
    body,
    actions,
    onAction: (action) => (action === 'save' ? save() : undefined),
    isDirty: () => model()?.dirty === true,
    dirtyLabel: rs('unsavedSettings', { room: room.name }),
    dirtyWhere: rs('unsavedWhere'),
  });
  handle.el.classList.add('hs-rs-sheet', 'is-room-settings');
  sheets.settings = { focus: () => nameInput.el.focus({ preventScroll: true }), handle };
  paint();
  void handle.result.then((value) => {
    if (sheets.settings?.handle === handle) sheets.settings = null;
    if (value === 'delete' && canDelete && !isReadOnly()) void remove();
  });
  return 'open';
}

/** Harness/debug snapshot (dev builds only). */
function roomSheetsState() {
  return { newRoom: Boolean(sheets.newRoom), settings: Boolean(sheets.settings), readOnly: isReadOnly(), supported: roomsSupported() };
}

function install() {
  if (!IS_CAPIZ || !globalThis.document) return;
  installRoomState();
  registerTeam('openNewRoom', (options) => openNewRoom(options && typeof options === 'object' ? options : {}));
  registerTeam('openRoomSettings', (id) => openRoomSettings(id));
  if (globalThis.__HS_BOOT?.dev === true) {
    registerTeam('roomSheetsState', roomSheetsState);
    registerTeam('roomPictureFromBytes', (bytes) => roomPictureFromBytes(bytes)); // harness: the picture path without a panel
  }
  // File › New Room… (⌥⌘N); payload keys are ignored.
  onStudioCommand('new-room', () => { void openNewRoom(); });
  // The shelf [+], the switcher and the rooms list show New room… / Room settings… once these entries exist: ask them
  // to re-read (the same event chat-core sends; they only re-read getTeam()).
  try { globalThis.dispatchEvent(new CustomEvent('hs:team-changed', { detail: { reason: 'rooms', source: 'room-sheets' } })); } catch { /* advisory */ }
}

try {
  install();
} catch (error) {
  console.warn('Capiz: the room sheets could not start', error?.message);
}
