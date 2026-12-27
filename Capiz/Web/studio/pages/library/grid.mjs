// Capiz › Library: the tile grid and the list (DESIGN §6.11), and the thumbnail loader.
//
// Thumbnails: GET /api/fs/read-data-url?path=&profile=<the chat's agent> (a local read, Tier A in the read-only test),
// only for tiles that scroll into view, at most 3 at a time, cached in memory for this window (large pictures are
// scaled down to 480 px first). A file Hermes can no longer read turns the tile into a "Missing" tile. Remote pictures
// are never fetched: they are link tiles. Rendering is incremental (120 items, then 120 more as the end scrolls into
// view), so 10,000 items stay quick.

import { isAbort } from '../../api.mjs';

const PAGE = 120;
const THUMB_CONCURRENCY = 3;
const THUMB_MAX_PX = 480;
const THUMB_SCALE_ABOVE = 180_000;  // data URL length above which a raster picture is scaled down
const THUMB_CACHE_MAX = 600;

/**
 * The thumbnail loader. root: the scroll container (IntersectionObserver root). Returns { observe(el, item, onState),
 * get(item) → Promise<{ status: 'ok'|'broken', url?, error? }>, peek(item), pause(), resume(), forget(item), stats() }.
 */
export function createThumbs({ api, root = null } = {}) {
  const cache = new Map();            // key → { status, url?, error? }
  const pending = new Map();          // key → promise
  const waiting = [];                 // queued jobs { key, item, resolve }
  const watchers = new Map();         // element → { item, onState }
  let active = 0;
  let controller = new AbortController();
  let paused = false;
  let loaded = 0;
  let broken = 0;

  const keyOf = (item) => `${item.profile}\u0000${item.value}`;

  function remember(key, entry) {
    cache.delete(key);
    cache.set(key, entry);
    while (cache.size > THUMB_CACHE_MAX) cache.delete(cache.keys().next().value);
  }

  async function shrink(dataUrl) {
    if (dataUrl.length < THUMB_SCALE_ABOVE || /^data:image\/svg/i.test(dataUrl) || typeof document === 'undefined') return dataUrl;
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = dataUrl;
      await img.decode();
      const scale = Math.min(1, THUMB_MAX_PX / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      if (scale >= 1) return dataUrl;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    } catch {
      return dataUrl;
    }
  }

  async function fetchOne(item, signal) {
    try {
      const payload = await api.rest('/api/fs/read-data-url', { query: { path: item.value }, profile: item.profile, signal, timeoutMs: 30_000 });
      const url = typeof payload?.dataUrl === 'string' ? payload.dataUrl : '';
      if (!/^data:image\//i.test(url)) return { status: 'broken', error: 'not_image' };
      loaded += 1;
      return { status: 'ok', url: await shrink(url) };
    } catch (error) {
      if (isAbort(error)) throw error;
      broken += 1;
      return { status: 'broken', error: error?.kind || 'error', code: error?.status || 0 };
    }
  }

  function pump() {
    while (!paused && active < THUMB_CONCURRENCY && waiting.length) {
      const job = waiting.shift();
      active += 1;
      const signal = controller.signal;
      fetchOne(job.item, signal).then((entry) => {
        remember(job.key, entry);
        job.resolve(entry);
      }, (error) => {
        job.resolve(null);
        void error;
      }).finally(() => {
        active -= 1;
        pending.delete(job.key);
        pump();
      });
    }
  }

  function get(item) {
    const key = keyOf(item);
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    if (pending.has(key)) return pending.get(key);
    const promise = new Promise((resolve) => { waiting.push({ key, item, resolve }); });
    pending.set(key, promise);
    pump();
    return promise;
  }

  const observer = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const watch = watchers.get(entry.target);
        if (!watch) continue;
        observer.unobserve(entry.target);
        watchers.delete(entry.target);
        void get(watch.item).then((result) => { if (result) watch.onState(result); });
      }
    }, { root, rootMargin: '300px' })
    : null;

  return {
    observe(element, item, onState) {
      const cached = cache.get(keyOf(item));
      if (cached) { onState(cached); return; }
      if (!observer) { void get(item).then((result) => { if (result) onState(result); }); return; }
      watchers.set(element, { item, onState });
      observer.observe(element);
    },
    get,
    peek(item) { return cache.get(keyOf(item)) || null; },
    forget(item) { cache.delete(keyOf(item)); },
    clear() { cache.clear(); loaded = 0; broken = 0; },
    pause() {
      paused = true;
      controller.abort();
      controller = new AbortController();
      for (const job of waiting.splice(0)) { pending.delete(job.key); job.resolve(null); }
    },
    resume() { paused = false; pump(); },
    unobserve(element) { if (element && watchers.has(element)) { observer?.unobserve(element); watchers.delete(element); } },
    unobserveAll() { for (const element of watchers.keys()) observer?.unobserve(element); watchers.clear(); },
    stats() { return { cached: cache.size, loaded, broken, active, queued: waiting.length }; },
    dispose() { observer?.disconnect(); watchers.clear(); controller.abort(); },
  };
}

/** The art of a tile without a picture: a document with its type, or a link with its site. */
export function itemArt(kit, item, { size = 'tile' } = {}) {
  const h = kit.h;
  if (item.kind === 'link') {
    return h('span', { class: ['hs-lib-art', 'is-link', `is-${size}`] },
      kit.icon(item.remoteImage ? 'image' : 'link', { size: size === 'tile' ? 22 : 14 }),
      size === 'tile' ? h('span', { class: 'hs-lib-art-host', text: item.host || item.value }) : null);
  }
  if (item.kind === 'image') {
    return h('span', { class: ['hs-lib-art', 'is-image', `is-${size}`] }, kit.icon('image', { size: size === 'tile' ? 24 : 14 }));
  }
  return h('span', { class: ['hs-lib-art', 'is-file', `is-${size}`, `is-${item.family || 'unknown'}`] },
    kit.icon('file', { size: size === 'tile' ? 26 : 14 }),
    size === 'tile' && item.badge ? h('span', { class: 'hs-lib-art-badge', text: item.ext ? item.ext.toUpperCase().slice(0, 5) : item.badge }) : null);
}

/**
 * The grid/list view. render({ sections, view, selectedId, scopeAll }) re-draws; setSelected(id) moves the highlight.
 * deps: { ctx, t, thumbs, onOpen(item, element) , sectionTitle(section) }.
 */
export function createGrid({ ctx, t, thumbs, onOpen, sectionTitle }) {
  const { kit } = ctx;
  const h = kit.h;
  const el = h('div', { class: 'hs-lib-view' });
  const sentinel = h('div', { class: 'hs-lib-sentinel', attrs: { 'aria-hidden': 'true' } });
  const more = h('p', { class: 'hs-lib-more' });
  let queue = [];             // [{ section, item }]
  let shown = 0;
  let view = 'grid';
  let selectedId = null;
  let scopeAll = true;
  const nodes = new Map();    // item id → element (the tile button, or the list row)
  const current = new Map();  // item id → the item as last rendered (click handlers read it from here)
  const sectionNodes = new Map();
  let observer = null;
  let reusable = new Map();   // nodes of the previous render, reused when the item looks the same (no thumbnail flicker)

  function mediaFor(item) {
    const media = h('span', { class: 'hs-lib-tile-media' });
    if (item.kind === 'image') {
      media.append(itemArt(kit, item, { size: view === 'grid' ? 'tile' : 'row' }));
      const cached = Boolean(thumbs.peek(item));
      thumbs.observe(media, item, (result) => applyThumb(media, item, result, { cached }));
    } else {
      media.append(itemArt(kit, item, { size: view === 'grid' ? 'tile' : 'row' }));
    }
    return media;
  }

  function applyThumb(media, item, result, { cached = false } = {}) {
    const tile = media.closest('[data-id]');
    if (result.status === 'ok' && result.url) {
      const img = new Image();
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      // Fade in only when someone can see it: a hidden window keeps CSS animations at their first frame.
      img.className = !cached && globalThis.document?.visibilityState === 'visible' ? 'hs-lib-thumb is-fading' : 'hs-lib-thumb';
      img.src = result.url;
      img.addEventListener('load', () => { media.replaceChildren(img); media.classList.add('has-thumb'); }, { once: true });
      img.addEventListener('error', () => markMissing(media, tile), { once: true });
    } else {
      markMissing(media, tile);
    }
    void item;
  }

  function markMissing(media, tile) {
    media.classList.add('is-missing');
    tile?.classList.add('is-missing');
    if (!media.querySelector('.hs-lib-missing')) media.append(h('span', { class: 'hs-lib-missing', text: t('missing') }));
  }

  function kindWord(item) {
    return item.kind === 'image' ? t('kindImage') : item.kind === 'link' ? t('kindLink') : t('kindFile');
  }

  function tile(item) {
    const meta = h('span', { class: 'hs-lib-tile-meta' },
      h('span', { class: 'hs-lib-tile-chat', text: item.chatTitle || t('untitledChat') }),
      scopeAll ? h('span', { class: 'hs-lib-tile-agent', text: item.profile }) : null);
    const name = h('span', { class: 'hs-lib-tile-name', text: item.name });
    const badges = item.kind === 'link' && item.remoteImage ? h('span', { class: 'hs-lib-tile-flag', text: t('imageLink') }) : null;
    const node = h('button', {
      class: ['hs-lib-tile', `is-${item.kind}`, item.id === selectedId && 'is-selected'],
      dataset: { id: item.id },
      title: item.kind === 'link' ? item.value : item.value,
      aria: { label: t('tileLabel', { kind: kindWord(item), name: item.name, chat: item.chatTitle || t('untitledChat') }), current: item.id === selectedId ? 'true' : 'false' },
      on: { click: (event) => onOpen(current.get(item.id) || item, event.currentTarget) },
    }, mediaFor(item), h('span', { class: 'hs-lib-tile-text' }, h('span', { class: 'hs-lib-tile-line' }, name, badges), meta));
    node.dataset.sig = signature(item);
    return node;
  }

  function signature(item) {
    return [view, scopeAll ? 1 : 0, item.name, item.chatTitle, item.profile, item.remoteImage ? 1 : 0, view === 'list' ? item.at : 0].join('\u0000');
  }

  function listRow(item) {
    const lead = mediaFor(item);
    lead.classList.add('is-row');
    const subtitle = t('rowSubtitle', { chat: item.chatTitle || t('untitledChat'), agent: item.profile });
    const handle = kit.row({
      id: item.id,
      leading: lead,
      title: item.name,
      subtitle: item.kind === 'link' ? `${item.host} · ${subtitle}` : subtitle,
      meta: item.at ? ctx.fmt.relTime(item.at) : '',
      selected: item.id === selectedId,
      onOpen: (event) => onOpen(current.get(item.id) || item, event.currentTarget),
      ariaLabel: t('tileLabel', { kind: kindWord(item), name: item.name, chat: item.chatTitle || t('untitledChat') }),
    });
    handle.el.classList.add('hs-lib-row', `is-${item.kind}`);
    handle.el.title = item.value;
    handle.el.dataset.sig = signature(item);
    return handle.el;
  }

  function markSelected(node, on) {
    if (!node) return;
    node.classList.toggle('is-selected', on);
    if (node.classList.contains('hs-k-row')) node.querySelector('.hs-k-row-main')?.setAttribute('aria-current', on ? 'true' : 'false');
    else node.setAttribute('aria-current', on ? 'true' : 'false');
  }

  function sectionFor(section) {
    let entry = sectionNodes.get(section.key);
    if (entry) return entry;
    const caption = h('h3', { class: 'hs-lib-section-title' }, h('span', { text: sectionTitle(section) }), h('span', { class: 'hs-lib-section-count', text: ctx.fmt.num(section.items.length) }));
    const body = view === 'grid' ? h('div', { class: 'hs-lib-grid', role: 'list' }) : h('div', { class: 'hs-k-group-list hs-lib-list', role: 'list' });
    const node = h('section', { class: ['hs-lib-section', view === 'grid' ? 'is-grid' : 'is-list'], dataset: { key: section.key } }, caption, body);
    entry = { node, body };
    sectionNodes.set(section.key, entry);
    el.insertBefore(node, more);
    return entry;
  }

  function renderMore() {
    const next = queue.slice(shown, shown + PAGE);
    for (const { section, item } of next) {
      const entry = sectionFor(section);
      let node = reusable.get(item.id);
      if (node && node.dataset.sig === signature(item)) {
        reusable.delete(item.id);
        markSelected(node, item.id === selectedId);
      } else {
        node = view === 'grid' ? tile(item) : listRow(item);
      }
      nodes.set(item.id, node);
      current.set(item.id, item);
      if (view === 'grid') entry.body.append(node.parentElement?.classList.contains('hs-lib-cell') ? node.parentElement : h('div', { class: 'hs-lib-cell', role: 'listitem' }, node));
      else entry.body.append(node);
    }
    shown += next.length;
    more.hidden = shown >= queue.length;
    more.textContent = ctx.common('showing', { shown: ctx.fmt.num(shown), total: ctx.fmt.num(queue.length) });
  }

  function ensureObserver(root) {
    if (observer || typeof IntersectionObserver !== 'function') return;
    observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && shown < queue.length) renderMore();
    }, { root, rootMargin: '600px' });
    observer.observe(sentinel);
  }

  // Arrow keys move between tiles (a grid row is the number of columns the layout shows).
  el.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const current = event.target instanceof Element ? event.target.closest('.hs-lib-tile, .hs-k-row-main') : null;
    if (!current) return;
    const all = [...el.querySelectorAll(view === 'grid' ? '.hs-lib-tile' : '.hs-k-row-main')];
    const index = all.indexOf(current);
    if (index < 0) return;
    let target = index;
    if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = all.length - 1;
    else if (view === 'list' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
      target = index + (forward ? 1 : -1);
    } else {
      const grid = current.closest('.hs-lib-grid');
      const columns = grid ? Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length) : 1;
      const sameSection = grid ? [...grid.querySelectorAll('.hs-lib-tile')] : all;
      const local = sameSection.indexOf(current);
      const step = event.key === 'ArrowDown' ? columns : -columns;
      const inSection = sameSection[local + step];
      if (inSection) target = all.indexOf(inSection);
      else target = index + (event.key === 'ArrowDown' ? Math.max(1, sameSection.length - local) : -Math.max(1, local + 1));
    }
    target = Math.max(0, Math.min(all.length - 1, target));
    if (target !== index) {
      event.preventDefault();
      all[target].focus();
      all[target].scrollIntoView?.({ block: 'nearest' });
    }
  });

  return {
    el,
    render({ sections, view: nextView = 'grid', selectedId: nextSelected = null, scopeAll: nextScopeAll = true, root = null }) {
      view = nextView === 'list' ? 'list' : 'grid';
      selectedId = nextSelected;
      scopeAll = nextScopeAll;
      // Nodes of the last render are kept for reuse; any left over after this render stop waiting for a thumbnail.
      for (const [id, node] of reusable) { if (!nodes.has(id)) thumbs.unobserve(node.querySelector('.hs-lib-tile-media')); }
      reusable = new Map(nodes);
      nodes.clear();
      current.clear();
      sectionNodes.clear();
      el.className = `hs-lib-view is-${view}`;
      el.replaceChildren(more, sentinel);
      queue = [];
      for (const section of sections) for (const item of section.items) queue.push({ section, item });
      shown = 0;
      ensureObserver(root);
      renderMore();
      // Keep rendering while the sentinel is already in view (a tall window shows more than one page).
      if (observer && shown < queue.length) { observer.unobserve(sentinel); observer.observe(sentinel); }
    },
    /** Drop nodes kept for reuse that the current render did not need (call after a render settles). */
    trim() {
      for (const node of reusable.values()) thumbs.unobserve(node.querySelector('.hs-lib-tile-media'));
      reusable.clear();
    },
    setSelected(id) {
      markSelected(selectedId ? nodes.get(selectedId) : null, false);
      selectedId = id;
      markSelected(id ? nodes.get(id) : null, true);
    },
    node(id) { return nodes.get(id) || null; },
    focus(id) {
      const node = nodes.get(id);
      const target = node?.classList.contains('hs-k-row') ? node.querySelector('.hs-k-row-main') : node;
      target?.focus?.({ preventScroll: false });
    },
    shownCount() { return shown; },
    total() { return queue.length; },
    dispose() { observer?.disconnect(); },
  };
}
