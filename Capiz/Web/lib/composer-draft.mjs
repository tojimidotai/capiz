// Capiz (P10): sessionStorage vanishes when the app quits (non-persistent web data store),
// so in native mode drafts are kept in the persistent stand-in (session-persistent-storage.mjs,
// written through to chrome.storage.local in the app's data folder). The per-panel instance id is
// regenerated every launch, so the native key is the app's one composer. Same synchronous API.
import { persistentStorageFor } from './session-persistent-storage.mjs';
import { IS_CAPIZ } from './studio-native.mjs';

export const COMPOSER_DRAFT_STORAGE_PREFIX = 'hermesBrowserComposerDraft';
export const COMPOSER_DRAFT_MAX_BYTES = 2_500_000;
export const COMPOSER_DRAFT_DATA_URL_MAX_CHARS = 400_000;

export function composerDraftStorageKey(instanceId = 'default') {
  if (IS_CAPIZ) return `${COMPOSER_DRAFT_STORAGE_PREFIX}:hermes-studio`;
  return `${COMPOSER_DRAFT_STORAGE_PREFIX}:${String(instanceId || '').trim() || 'default'}`;
}

export function composerDraftIsEmpty(draft = null) {
  if (!draft || typeof draft !== 'object') return true;
  const text = String(draft.text || '').trim();
  const attachments = Array.isArray(draft.attachments) ? draft.attachments : [];
  return !text && attachments.length === 0;
}

export function serializeComposerAttachment(attachment = {}, { allowDataUrl = true } = {}) {
  if (!attachment || typeof attachment !== 'object') return null;
  const kind = String(attachment.kind || '').trim();
  if (!kind) return null;
  const label = String(attachment.label || attachment.name || '').trim();
  const name = String(attachment.name || attachment.label || '').trim();
  const localPath = String(attachment.localPath || '').trim();
  const next = {
    id: String(attachment.id || ''),
    kind,
    // The paste-artifact marker must survive a draft reload so a restored
    // large paste is still sent as a bounded excerpt, not the raw body.
    source: String(attachment.source || ''),
    label,
    name,
    detail: String(attachment.detail || ''),
    localPath,
    savedFilename: String(attachment.savedFilename || ''),
    mimeType: String(attachment.mimeType || attachment.type || ''),
    type: String(attachment.type || attachment.mimeType || ''),
    savedSize: Number(attachment.savedSize || 0) || 0,
    size: Number(attachment.size || attachment.savedSize || 0) || 0,
    text: String(attachment.text || ''),
    blobId: String(attachment.blobId || ''),
    isText: attachment.isText === true,
    textTruncated: attachment.textTruncated === true,
    fileRefText: String(attachment.fileRefText || ''),
  };
  const dataUrl = String(attachment.dataUrl || '');
  if (
    allowDataUrl
    && !localPath
    && dataUrl.startsWith('data:image/')
    && dataUrl.length <= COMPOSER_DRAFT_DATA_URL_MAX_CHARS
  ) {
    next.dataUrl = dataUrl;
  }
  return next;
}

export function serializeComposerDraft({ text = '', attachments = [] } = {}, { allowDataUrl = true } = {}) {
  return {
    version: 1,
    text: String(text || ''),
    attachments: (Array.isArray(attachments) ? attachments : [])
      .map((item) => serializeComposerAttachment(item, { allowDataUrl }))
      .filter(Boolean),
  };
}

export function persistComposerDraft(requestedStorage, { instanceId, text = '', attachments = [] } = {}) {
  const storage = persistentStorageFor(requestedStorage);
  if (!storage || typeof storage.setItem !== 'function') return { ok: false, reason: 'no-storage' };
  const key = composerDraftStorageKey(instanceId);
  const draft = serializeComposerDraft({ text, attachments });
  if (composerDraftIsEmpty(draft)) {
    try { storage.removeItem?.(key); } catch { /* quota / private mode */ }
    return { ok: true, cleared: true };
  }
  try {
    let encoded = JSON.stringify(draft);
    let slimmed = false;
    if (encoded.length > COMPOSER_DRAFT_MAX_BYTES) {
      const slim = serializeComposerDraft({ text, attachments }, { allowDataUrl: false });
      encoded = JSON.stringify(slim);
      slimmed = true;
    }
    if (encoded.length > COMPOSER_DRAFT_MAX_BYTES) {
      return { ok: false, reason: 'too-large' };
    }
    storage.setItem(key, encoded);
    return { ok: true, slimmed };
  } catch (error) {
    return { ok: false, reason: error?.message || String(error) };
  }
}

export function loadComposerDraft(requestedStorage, { instanceId } = {}) {
  const storage = persistentStorageFor(requestedStorage);
  try {
    const raw = storage?.getItem?.(composerDraftStorageKey(instanceId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1) return null;
    const draft = serializeComposerDraft(parsed);
    return composerDraftIsEmpty(draft) ? null : draft;
  } catch {
    return null;
  }
}

export function clearComposerDraft(requestedStorage, { instanceId } = {}) {
  const storage = persistentStorageFor(requestedStorage);
  try {
    storage?.removeItem?.(composerDraftStorageKey(instanceId));
    return true;
  } catch {
    return false;
  }
}

// Capiz (Stage 3, s3-fix s3-rev-core-1): the drafts of the conversations that are not on screen, one per
// conversation key (`room:<id>`, `chat:<profile>:<session>`, `new:<profile>`; built in chat-core). The composer shows
// only the open conversation's draft; the others wait here, so a draft typed for one agent never follows the user into
// another agent's chat. Persistent like the composer's own draft (the stand-in storage in native mode).
export const PARKED_DRAFTS_STORAGE_KEY = `${COMPOSER_DRAFT_STORAGE_PREFIX}:parked`;
export const PARKED_DRAFTS_MAX = 24;
export const PARKED_DRAFTS_MAX_CHARS = 1_500_000;
const PARKED_KEY_RE = /^(room|chat|new):[^\s]{1,300}$/;

/** Entries [[key, {text, attachments, at}]] → the JSON written to storage (newest kept first within the caps; pure). */
export function encodeParkedDrafts(entries = []) {
  const list = (Array.isArray(entries) ? entries : [])
    .filter((entry) => Array.isArray(entry) && PARKED_KEY_RE.test(String(entry[0] || '')) && entry[1] && typeof entry[1] === 'object')
    .map(([key, draft]) => ({ key: String(key), at: Number(draft.at) || 0, text: draft.text, attachments: draft.attachments }))
    .filter((entry) => !composerDraftIsEmpty(entry))
    .sort((a, b) => b.at - a.at)
    .slice(0, PARKED_DRAFTS_MAX);
  for (const allowDataUrl of [true, false]) {
    const kept = list.map((entry) => ({ key: entry.key, at: entry.at, ...serializeComposerDraft(entry, { allowDataUrl }) }));
    while (kept.length) {
      const encoded = JSON.stringify({ version: 1, drafts: kept });
      if (encoded.length <= PARKED_DRAFTS_MAX_CHARS) return encoded;
      if (allowDataUrl) break;
      kept.pop(); // still too large without pictures: the oldest draft goes
    }
  }
  return JSON.stringify({ version: 1, drafts: [] });
}

/** The stored JSON → entries [[key, {text, attachments, at}]] (unknown shapes dropped; pure). */
export function decodeParkedDrafts(raw = '') {
  try {
    const parsed = JSON.parse(String(raw || ''));
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.drafts)) return [];
    return parsed.drafts.slice(0, PARKED_DRAFTS_MAX)
      .filter((entry) => entry && PARKED_KEY_RE.test(String(entry.key || '')))
      .map((entry) => {
        const draft = serializeComposerDraft(entry);
        return [String(entry.key), { text: draft.text, attachments: draft.attachments, at: Number(entry.at) || 0 }];
      })
      .filter(([, draft]) => !composerDraftIsEmpty(draft));
  } catch {
    return [];
  }
}

export function saveParkedDrafts(requestedStorage, entries = []) {
  const storage = persistentStorageFor(requestedStorage);
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    const encoded = encodeParkedDrafts(entries);
    if (encoded === JSON.stringify({ version: 1, drafts: [] })) storage.removeItem?.(PARKED_DRAFTS_STORAGE_KEY);
    else storage.setItem(PARKED_DRAFTS_STORAGE_KEY, encoded);
    return true;
  } catch {
    return false;
  }
}

export function loadParkedDrafts(requestedStorage) {
  const storage = persistentStorageFor(requestedStorage);
  try {
    return decodeParkedDrafts(storage?.getItem?.(PARKED_DRAFTS_STORAGE_KEY) || '');
  } catch {
    return [];
  }
}

/** Whose draft the composer's saved draft is (a conversation key as above), so a relaunch shows it there only. */
export const DRAFT_OWNER_STORAGE_KEY = `${COMPOSER_DRAFT_STORAGE_PREFIX}:owner`;

export function saveDraftOwner(requestedStorage, key = '') {
  const storage = persistentStorageFor(requestedStorage);
  const clean = String(key || '');
  if (!storage || !PARKED_KEY_RE.test(clean)) return false;
  try {
    if (storage.getItem?.(DRAFT_OWNER_STORAGE_KEY) !== clean) storage.setItem(DRAFT_OWNER_STORAGE_KEY, clean);
    return true;
  } catch {
    return false;
  }
}

export function loadDraftOwner(requestedStorage) {
  const storage = persistentStorageFor(requestedStorage);
  try {
    const value = String(storage?.getItem?.(DRAFT_OWNER_STORAGE_KEY) || '');
    return PARKED_KEY_RE.test(value) ? value : '';
  } catch {
    return '';
  }
}
