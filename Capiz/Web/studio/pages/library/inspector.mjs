// Capiz › Library: the inspector (DESIGN §6.11). Shows one item: a preview, its actions and where it came from.
//
// Actions (all local to this Mac; Hermes runs here, so its paths are local paths):
//   Open            native shell.openPath (documents and pictures open in their default app; archives and unknown types
//                   ask first; apps, installers and scripts are refused, as in the chat's file cards)
//   Reveal in Finder native shell.reveal
//   Save a copy…    GET /api/files/download?path= through native gateway.download (save panel). Off in the read-only test.
//   Open in browser native shell.openExternal (links only); Copy link / Copy path: native clipboard.writeText
//   Open chat       ctx.app.openSession(session, { profile })
// Previews: pictures and small text files through GET /api/fs/read-data-url (local read, Tier A); remote pictures are
// never fetched.

import { isAbort } from '../../api.mjs';
import { nativeCall } from '../../../lib/studio-native.mjs';

const TEXT_PREVIEW_KINDS = new Set(['text', 'markdown', 'csv', 'json']);
const TEXT_PREVIEW_MAX_LINES = 60;
const TEXT_PREVIEW_MAX_DATA = 400_000; // data URL characters (≈ 300 KB of text)
const ASK_FIRST_FAMILIES = new Set(['archive', 'unknown']);
const FILE_KIND_KEYS = {
  pdf: 'kindPdf', html: 'kindHtml', text: 'kindText', csv: 'kindCsv', json: 'kindJson', markdown: 'kindMarkdown',
  sheet: 'kindSheet', document: 'kindDocument', presentation: 'kindPresentation', archive: 'kindArchive', video: 'kindVideo',
  audio: 'kindAudio',
};

function decodeDataUrlText(dataUrl) {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return '';
  const meta = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  if (!/;base64/i.test(meta)) {
    try { return decodeURIComponent(body); } catch { return body; }
  }
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

async function callNative(op, args) {
  const result = await nativeCall(op, args);
  if (result === false || result?.ok === false) {
    const error = new Error(String(result?.error || '').trim() || 'The Mac refused this.');
    throw error;
  }
  return result;
}

/**
 * deps: { ctx, t, frame, onClose, onOpenChat(item) }. Returns { open(item), close(), isOpen(), currentId(), refresh() }.
 */
export function createInspector({ ctx, t, frame, onClose, onOpenChat }) {
  const { kit } = ctx;
  const h = kit.h;
  const panel = kit.inspector(frame, { onClose: () => { current = null; controller?.abort(); onClose?.(); } });
  let current = null;
  let controller = null;

  function toastError(title, error) {
    if (isAbort(error)) return;
    // Not sticky: these follow a click in the inspector, and a sticky toast can cover a sheet opened next (carry-forward j).
    ctx.toast({ kind: 'error', title, detail: String(error?.fullMessage ?? error?.message ?? '').split(/\n\s*\n/)[0].slice(0, 400), duration: 9000 });
  }

  async function openFile(item) {
    if (item.blocked) { ctx.toast({ kind: 'warning', title: t('openFailed', { name: item.name }), detail: t('blockedOpen') }); return; }
    if (ASK_FIRST_FAMILIES.has(item.family)) {
      const ok = await kit.confirm({ title: t('openConfirmTitle', { name: item.name }), message: t('openConfirmMessage'), confirmLabel: t('openConfirm'), tone: 'consequential' });
      if (!ok) return;
    }
    try { await callNative('shell.openPath', { path: item.value }); } catch (error) { toastError(t('openFailed', { name: item.name }), error); }
  }

  async function reveal(item) {
    try { await callNative('shell.reveal', { path: item.value }); } catch (error) { toastError(t('revealFailed', { name: item.name }), error); }
  }

  async function saveCopy(item, button) {
    if (ctx.readOnly) return;
    button?.setBusy(true);
    try {
      // hermes.download throws a HermesError when the native download fails (status 413/404/403, a read-only refusal),
      // so a failure is told apart from a cancelled save panel ({saved:false}).
      const result = await ctx.api.download('/api/files/download', { query: { path: item.value }, profile: item.profile, suggestedName: item.name });
      if (result?.saved) {
        const where = String(result.path || '').split('/').pop();
        ctx.toast({ kind: 'success', title: t('saved'), detail: where || item.name });
      }
    } catch (error) {
      const text = String(error?.message || '');
      const status = Number(error?.status) || 0;
      const friendly = status === 413 || error?.code === 'too_large' || /\b413\b/.test(text) ? t('saveTooLarge')
        : status === 404 || /\b404\b/.test(text) ? t('previewMissing')
          : status === 403 || /\b403\b/.test(text) ? t('saveRefused') : '';
      toastError(t('saveFailed', { name: item.name }), friendly ? { message: friendly } : error);
    } finally {
      button?.setBusy(false);
    }
  }

  async function copy(text) {
    try {
      await callNative('clipboard.writeText', { text: String(text) });
      ctx.toast({ kind: 'success', title: t('copied'), duration: 1800 });
    } catch (error) {
      toastError(t('copyFailed'), error);
    }
  }

  async function openLink(item) {
    try { await callNative('shell.openExternal', { url: item.value }); } catch (error) { toastError(t('linkOpenFailed'), error); }
  }

  function kindText(item) {
    if (item.kind === 'link') return item.remoteImage ? t('kindWebImage') : t('kindWebLink');
    if (item.kind === 'image') return t('kindImageOf', { badge: (item.ext || 'image').toUpperCase() });
    const named = FILE_KIND_KEYS[item.fileKind];
    return named ? t(named) : t('kindFileOf', { badge: item.ext ? item.ext.toUpperCase() : item.badge });
  }

  function previewBox(item, signal, onMissing = () => {}) {
    const box = h('div', { class: ['hs-lib-preview', `is-${item.kind}`] });
    if (item.kind === 'link') {
      box.append(h('div', { class: 'hs-lib-preview-art' }, kit.icon(item.remoteImage ? 'image' : 'globe', { size: 30 }), h('span', { class: 'hs-lib-preview-host', text: item.host || item.value })));
      if (item.remoteImage) box.append(h('p', { class: 'hs-lib-preview-note', text: t('previewRemote') }));
      return box;
    }
    if (item.kind === 'image') {
      const stage = h('div', { class: 'hs-lib-preview-stage is-loading' }, kit.spinner({ size: 14, label: t('previewLoading') }));
      box.append(stage);
      ctx.api.rest('/api/fs/read-data-url', { query: { path: item.value }, profile: item.profile, signal, timeoutMs: 30_000 }).then((payload) => {
        const url = typeof payload?.dataUrl === 'string' ? payload.dataUrl : '';
        if (!/^data:image\//i.test(url)) throw Object.assign(new Error('not an image'), { kind: 'invalid' });
        const img = new Image();
        img.alt = item.caption || item.name;
        img.className = 'hs-lib-preview-img';
        img.decoding = 'async';
        img.src = url;
        img.addEventListener('load', () => { stage.classList.remove('is-loading'); stage.replaceChildren(img); }, { once: true });
        img.addEventListener('error', () => missing(stage, 'missing'), { once: true });
      }).catch((error) => {
        if (isAbort(error)) return;
        missing(stage, error?.status === 413 ? 'tooLarge' : 'missing');
        if (error?.kind === 'not_found' || error?.status === 403) onMissing();
      });
      return box;
    }
    // Files: a type card, and for small text files the first lines.
    box.append(h('div', { class: ['hs-lib-preview-art', 'is-file', `is-${item.family || 'unknown'}`] }, kit.icon('file', { size: 30 }), h('span', { class: 'hs-lib-preview-ext', text: item.ext ? item.ext.toUpperCase() : item.badge })));
    if (TEXT_PREVIEW_KINDS.has(item.fileKind)) {
      const slot = h('div', { class: 'hs-lib-text-preview' });
      box.append(slot);
      ctx.api.rest('/api/fs/read-data-url', { query: { path: item.value }, profile: item.profile, signal, timeoutMs: 30_000 }).then((payload) => {
        const url = typeof payload?.dataUrl === 'string' ? payload.dataUrl : '';
        if (!url || url.length > TEXT_PREVIEW_MAX_DATA) { slot.remove(); return; }
        const text = decodeDataUrlText(url);
        const lines = text.split('\n');
        const shownLines = lines.slice(0, TEXT_PREVIEW_MAX_LINES);
        slot.append(h('p', { class: 'hs-lib-caption', text: t('previewText') }));
        if (item.fileKind === 'markdown') slot.append(h('div', { class: 'hs-lib-md' }, kit.markdown(shownLines.join('\n'))));
        else slot.append(h('pre', { class: 'hs-lib-mono', text: shownLines.join('\n') }));
        if (lines.length > TEXT_PREVIEW_MAX_LINES) slot.append(h('p', { class: 'hs-lib-preview-note', text: t('previewCut', { count: TEXT_PREVIEW_MAX_LINES }) }));
      }).catch((error) => {
        if (isAbort(error)) return;
        slot.replaceChildren(h('p', { class: 'hs-lib-preview-note is-warn', text: error?.status === 413 ? t('previewTooLarge') : t('previewMissing') }));
        if (error?.kind === 'not_found' || error?.status === 403) onMissing();
      });
    }
    return box;
  }

  function missing(stage, why) {
    stage.classList.remove('is-loading');
    stage.classList.add('is-missing');
    stage.replaceChildren(kit.icon('image', { size: 26 }), h('p', { class: 'hs-lib-preview-note', text: why === 'tooLarge' ? t('previewTooLarge') : t('previewMissing') }));
  }

  function actionsFor(item, handles = []) {
    const row = h('div', { class: 'hs-lib-actions' });
    if (item.kind === 'link') {
      row.append(kit.button({ label: t('openLink'), kind: 'primary', size: 'small', icon: 'external', onClick: () => openLink(item) }).el,
        kit.button({ label: t('copyLink'), kind: 'secondary', size: 'small', icon: 'copy', onClick: () => copy(item.value) }).el);
      return row;
    }
    const open = kit.button({ label: t('open'), kind: 'primary', size: 'small', icon: 'external', onClick: () => openFile(item), disabled: item.blocked, disabledReason: t('blockedOpen') });
    const revealButton = kit.button({ label: t('reveal'), kind: 'secondary', size: 'small', icon: 'reveal', onClick: () => reveal(item) });
    const save = kit.button({ label: t('saveCopy'), kind: 'secondary', size: 'small', icon: 'download', onClick: (event, handle) => saveCopy(item, handle) });
    if (ctx.readOnly) kit.disableForReadOnly(save);
    row.append(open.el, revealButton.el, save.el);
    handles.push(open, revealButton, save);
    return row;
  }

  function details(item) {
    const rows = [];
    const kv = (title, value, extra = {}) => kit.row({ kv: true, title, meta: value, ...extra });
    rows.push(kv(t('rowKind'), kindText(item)));
    if (item.kind === 'link') {
      rows.push(kv(t('rowSite'), item.host || '—'));
    }
    if (item.tool) rows.push(kv(t('rowMadeBy'), h('span', { class: 'hs-lib-mono-inline', text: item.tool })));
    rows.push(kv(t('rowAgent'), item.profile));
    if (item.at) rows.push(kv(t('rowFound'), ctx.fmt.dateTime(item.at, { style: 'medium' })));
    const where = h('div', { class: 'hs-lib-where' },
      h('p', { class: 'hs-lib-caption', text: item.kind === 'link' ? t('rowLink') : t('rowLocation') }),
      h('div', { class: 'hs-lib-path' }, h('code', { class: 'hs-lib-path-text', text: item.value }),
        kit.button({ icon: 'copy', kind: 'plain', size: 'small', title: item.kind === 'link' ? t('copyLink') : t('copyPath'), ariaLabel: item.kind === 'link' ? t('copyLink') : t('copyPath'), onClick: () => copy(item.value) }).el));
    const chatRow = kit.row({
      leading: 'chats',
      title: item.chatTitle || t('untitledChat'),
      subtitle: item.profile,
      accessory: kit.button({ label: t('openChat'), kind: 'secondary', size: 'small', onClick: () => onOpenChat(item) }).el,
    });
    const groups = [
      where,
      kit.insetGroup({ rows }).el,
      kit.insetGroup({ title: t('rowChat'), rows: [chatRow] }).el,
    ];
    if (item.alsoIn?.length) {
      groups.push(kit.insetGroup({
        title: t('rowAlsoIn'),
        count: item.alsoIn.length,
        rows: item.alsoIn.slice(0, 8).map((entry) => kit.row({
          leading: 'chats',
          title: entry.chatTitle || t('untitledChat'),
          subtitle: entry.profile,
          meta: entry.at ? ctx.fmt.relTime(entry.at) : '',
          onOpen: () => onOpenChat({ ...item, sessionId: entry.sessionId, profile: entry.profile }),
        })),
      }).el);
    }
    return groups;
  }

  function build(item, signal) {
    const caption = item.caption ? h('p', { class: 'hs-lib-insp-caption', text: item.caption }) : null;
    const handles = [];
    // A file Hermes can no longer find cannot be opened, shown or copied either.
    const onMissing = () => { for (const handle of handles) handle.setDisabled(true, t('previewMissing')); };
    const preview = previewBox(item, signal, onMissing);
    return h('div', { class: 'hs-lib-insp' }, preview, caption, actionsFor(item, handles), ...details(item));
  }

  return {
    open(item) {
      controller?.abort();
      controller = new AbortController();
      current = item;
      panel.open(build(item, controller.signal), { title: item.name });
    },
    close() { panel.close(); },
    isOpen: () => panel.isOpen(),
    currentId: () => (current ? current.id : null),
    current: () => current,
  };
}
