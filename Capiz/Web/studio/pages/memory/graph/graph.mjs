// Capiz › Memory › Graph (DESIGN §6.6, BUILD-PLAN §7 P-memgraph): a map of what one agent has learned.
// Learned skills (made by Hermes, taught with /learn, or used) are circles grouped in soft category outlines, sized by
// use; every MEMORY.md and USER.md entry is a rounded square on an outer arc. Solid lines join related skills, dotted
// lines join a memory to the skills it mentions. A list view shows the same data as inset groups.
//
// Data: GET /api/learning/graph?profile=<agent> only (REST: the learning.* RPCs cannot reach other agents,
// memory-graph-inbox-library §0.3); the inspector reads GET /api/learning/node?id=. Writes: PUT/DELETE
// /api/learning/node through editor.mjs (memory nodes use the Memory page's own editor and delete confirm when the
// page provides them). Both reads are Tier A in the read-only test; every write control is disabled there.
//
// Tab contract (P-memory's index.mjs, tests/stage2/memory/NOTES.md): mountTab(root, ctx) with a live ctx (frame,
// inspector, host); the parent clears toolbar/primary/subtitle/freshness and sets layout l4 before show(). Under the
// _host dev page the ctx is a spread copy without inspector/host, so this module keeps its own inspector then and
// never relies on ctx.signal (it uses its own AbortController per load, aborted on hide and when superseded).

import { isAbort } from '../../../api.mjs';
import { pageStrings } from '../../../i18n.mjs';
import STRINGS from './strings.mjs';
import {
  FILTERS, LARGE_GRAPH, normalizeGraph, visibleSet, searchMatches, listOrder, summaryCounts, relationsOf, reselectId,
  categoryTitle, originKey, isStaleMessage, shortLabel, frontmatterDescription,
} from './model.mjs';
import { computeLayout } from './layout.mjs';
import { createGraphView, paletteIndex } from './render.mjs';
import { renderListView } from './list-view.mjs';
import { editSkill, archiveSkill, editMemoryFallback, deleteMemoryFallback } from './editor.mjs';

export const tab = Object.freeze({ id: 'graph', title: 'Graph', css: './graph.css' });

const STALE_MS = 5 * 60_000;            // DESIGN §3.7: data older than 5 min re-fetches on show
const RELOAD_AFTER_WRITE_MS = 250;
const SKILLS_EVENT_MS = 1500;
const SESSIONS_EVENT_MS = 5000;
const CSS_HREF = new URL('./graph.css', import.meta.url).href;

const ICONS = {
  'memory-graph:fit': '<path d="M2.75 6V3.75a1 1 0 0 1 1-1H6M10 2.75h2.25a1 1 0 0 1 1 1V6M13.25 10v2.25a1 1 0 0 1-1 1H10M6 13.25H3.75a1 1 0 0 1-1-1V10"/>',
  'memory-graph:map': '<circle cx="4.25" cy="11.25" r="1.9"/><circle cx="11.5" cy="4.5" r="1.9"/><circle cx="12" cy="11.75" r="1.3"/><path d="M5.65 9.9 10.1 5.85M6.15 11.4h4.55"/>',
};

/** The tab's stylesheet, once (the Memory page loads it too; the _host dev page does not). */
function ensureStylesheet() {
  const doc = globalThis.document;
  if (!doc || doc.querySelector(`link[data-hs-tab-css="${CSS_HREF}"]`)) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = CSS_HREF;
  link.dataset.hsTabCss = CSS_HREF;
  doc.head.append(link);
}

const now = () => globalThis.performance?.now?.() ?? Date.now();
const reducedMotion = () => Boolean(globalThis.document?.documentElement?.classList.contains('hs-reduced-motion'));

function graphSignature(model) {
  const parts = model.nodes.map((n) => `${n.id}|${n.useCount}|${n.state}|${n.pinned ? 1 : 0}|${n.label}`);
  parts.push('#', ...model.edges.map((e) => e.id));
  return parts.join('\n');
}

export async function mountTab(root, ctx) {
  const { kit, fmt } = ctx;
  const c = ctx.common;
  const t = pageStrings('memory.graph', STRINGS);
  const h = kit.h;
  const frame = ctx.frame;
  kit.registerIcons(ICONS);
  ensureStylesheet();

  // One inspector: the page's shared one, or (alone in the _host dev page) our own on the frame.
  let ownInspector = null;
  const inspector = ctx.inspector || (() => {
    ownInspector = kit.inspector(frame, { onClose: () => inspectorClosed() });
    return {
      open(node, { title = '', actions = [] } = {}) { ownInspector.open(node, { title, actions }); },
      close() { ownInspector.close(); },
      isOpen: () => ownInspector.isOpen(),
      setTitle: (text) => ownInspector.setTitle(text),
      get body() { return ownInspector.body; },
    };
  })();

  const state = {
    profile: null,
    model: null,
    signature: '',
    layout: null,
    loadedAt: null,
    error: null,
    stale: false,
    visible: false,
    filter: 'all',
    query: '',
    selected: null,
    pendingSelect: null,
    userView: null,          // 'graph' | 'list' once the person picked one (per load of a large map: see render)
    largeMapOK: false,
    autoFit: true,
    savedView: null,
    loads: 0,
    loadMs: 0,
    layoutMs: 0,
    drawMs: 0,
    errors: [],
  };
  let graph = null;
  let graphModel = null;
  let list = null;
  let controller = null;
  let loadToken = 0;
  let nodeToken = 0;
  let reloadTimer = 0;
  let readySettled = true;
  let resolveReady = () => {};
  let ready = Promise.resolve();
  const offs = [];

  // ---- DOM ------------------------------------------------------------------------------------------------------
  root.classList.add('hs-mg-pane');
  const canvasHost = h('div', { class: 'hs-mg-canvas' });
  const summaryText = h('span', { class: 'hs-mg-summary-text' });
  const summaryAction = h('span', { class: 'hs-mg-summary-action' });
  const summary = h('div', { class: 'hs-mg-summary', role: 'status', attrs: { 'aria-live': 'polite' } }, summaryText, summaryAction);
  const legend = h('div', { class: 'hs-mg-legend', attrs: { 'aria-hidden': 'true' } },
    h('span', { class: 'hs-mg-legend-item' }, h('span', { class: 'hs-mg-key is-skill' }), t('legendSkill')),
    h('span', { class: 'hs-mg-legend-item' }, h('span', { class: 'hs-mg-key is-memory' }), t('legendMemory')),
    h('span', { class: 'hs-mg-legend-item' }, h('span', { class: 'hs-mg-key is-related' }), t('legendRelated')),
    h('span', { class: 'hs-mg-legend-item' }, h('span', { class: 'hs-mg-key is-mention' }), t('legendMentions')),
    h('span', { class: 'hs-mg-legend-item' }, h('span', { class: 'hs-mg-key is-pinned' }), t('legendPinned')),
    h('span', { class: 'hs-mg-legend-hint' }, t('legendHint')));
  const stage = h('div', { class: 'hs-mg-stage', hidden: true }, canvasHost, summary, legend);
  const listWrap = h('div', { class: 'hs-mg-list', hidden: true });
  const statePane = h('div', { class: 'hs-mg-state', hidden: true });
  root.replaceChildren(stage, listWrap, statePane);
  frame.watchScroll?.(listWrap);

  // ---- toolbar ----------------------------------------------------------------------------------------------------
  const filterItems = () => FILTERS.map((id) => ({ id, title: t(`filter${id.charAt(0).toUpperCase()}${id.slice(1)}`) }));
  // foldable: a compact frame folds it into its "Filter" menu (the hidden pop-up twin it needed before went).
  const filterSeg = kit.segmented({ items: filterItems(), value: state.filter, role: 'radiogroup', ariaLabel: t('filterLabel'), foldable: true, onChange: (id) => setFilter(id) });
  filterSeg.el.classList.add('hs-mg-filter-seg');
  let filterOff = false;
  const search = kit.searchField({ placeholder: t('searchPlaceholder'), ariaLabel: t('searchLabel'), onInput: (text) => setQuery(text), onSubmit: () => jumpToMatch() });
  search.el.classList.add('hs-mg-search');
  const zoomOut = kit.button({ icon: 'minus', kind: 'secondary', size: 'small', title: t('zoomOut'), ariaLabel: t('zoomOut'), onClick: () => { state.autoFit = false; graph?.zoomOut(); } });
  const zoomIn = kit.button({ icon: 'plus', kind: 'secondary', size: 'small', title: t('zoomIn'), ariaLabel: t('zoomIn'), onClick: () => { state.autoFit = false; graph?.zoomIn(); } });
  const zoomFit = kit.button({ icon: 'memory-graph:fit', kind: 'secondary', size: 'small', title: t('zoomFit'), ariaLabel: t('zoomFit'), onClick: () => { state.autoFit = true; graph?.fit(); } });
  const zoomGroup = h('div', { class: 'hs-mg-zoom', role: 'group', aria: { label: t('zoomFit') } }, zoomOut.el, zoomIn.el, zoomFit.el);
  const viewButton = kit.button({ icon: 'list', label: t('showList'), kind: 'secondary', title: t('showListLong'), className: 'hs-mg-view-toggle', onClick: () => toggleView() });

  function setChrome() {
    frame.setToolbar([filterSeg, search, zoomGroup, viewButton]);
    frame.setSubtitle(state.model && state.profile === ctx.scope.get() ? t('subtitle', { agent: ctx.scope.get() }) : t('subtitleLoading', { agent: ctx.scope.get() }));
    frame.setFreshness(state.loadedAt);
    syncToolbar();
  }

  function effectiveView() {
    if (!state.model) return 'graph';
    if (state.userView) return state.userView;
    return state.model.counts.nodes > LARGE_GRAPH && !state.largeMapOK ? 'list' : 'graph';
  }

  function syncToolbar() {
    const mode = effectiveView();
    const has = Boolean(state.model && !state.model.empty);
    viewButton.set({ icon: mode === 'graph' ? 'list' : 'memory-graph:map', label: mode === 'graph' ? t('showList') : t('showGraph'), title: mode === 'graph' ? t('showListLong') : t('showGraphLong'), disabled: !has });
    viewButton.el.setAttribute('aria-label', mode === 'graph' ? t('showListLong') : t('showGraphLong'));
    for (const btn of [zoomOut, zoomIn, zoomFit]) btn.setDisabled(!has || mode !== 'graph');
    zoomGroup.hidden = mode !== 'graph';
    // Nothing to filter without a map (the error and empty states): the filter goes off with zoom (w2check gap).
    if (filterOff !== !has) {
      filterOff = !has;
      filterSeg.setItems(filterItems().map((item) => ({ ...item, disabled: filterOff })));
    }
    filterSeg.set(state.filter);
  }

  // ---- loading ------------------------------------------------------------------------------------------------------
  function newReady() {
    if (!readySettled) return;
    readySettled = false;
    ready = new Promise((resolve) => { resolveReady = resolve; });
  }
  function settleReady() {
    if (readySettled) return;
    readySettled = true;
    resolveReady();
  }

  function showState(node) {
    statePane.replaceChildren(node);
    statePane.hidden = false;
    stage.hidden = true;
    listWrap.hidden = true;
  }

  function showLoading(text) {
    showState(h('div', { class: 'hs-mg-loading', role: 'status' }, kit.spinner({ size: 18, label: text }), h('p', { text })));
  }

  async function load({ quiet = false } = {}) {
    const profile = ctx.scope.get();
    const token = ++loadToken;
    try { controller?.abort(); } catch { /* ignore */ }
    controller = new AbortController();
    const signal = controller.signal;
    const sameAgent = state.model && state.profile === profile;
    if (!quiet || !sameAgent) showLoading(t('subtitleLoading', { agent: profile }));
    else frame.setFreshness('updating');
    const started = now();
    try {
      const payload = await ctx.api.rest('/api/learning/graph', { profile, signal });
      if (token !== loadToken) return;
      state.loadMs = Math.round(now() - started);
      state.loads += 1;
      applyModel(normalizeGraph(payload), profile);
    } catch (error) {
      if (token !== loadToken || isAbort(error)) return;
      state.errors = [String(error?.kind || 'error')];
      if (quiet && sameAgent) {
        frame.setFreshness(state.loadedAt);
        ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: String(error?.fullMessage ?? error?.message ?? '') });
      } else {
        state.error = error;
        state.model = null;
        state.profile = profile;
        dropGraph();
        closeInspector();
        frame.setSubtitle(t('subtitle', { agent: profile }));
        frame.setFreshness(null);
        showState(kit.errorState({ error: Object.assign(error, { message: String(error?.fullMessage ?? error?.message ?? '') }), onRetry: () => { void load(); } }));
        syncToolbar();
      }
    } finally {
      if (token === loadToken) settleReady();
    }
  }

  let reloadDue = 0;
  function scheduleReload(delay) {
    const due = Date.now() + delay;
    if (reloadTimer && reloadDue <= due) return;      // an earlier re-read is already on its way
    clearTimeout(reloadTimer);
    reloadDue = due;
    reloadTimer = setTimeout(() => {
      reloadTimer = 0;
      if (state.visible) void load({ quiet: true, reason: 'changed' });
      else state.stale = true;
    }, delay);
  }

  function applyModel(model, profile) {
    const sameAgent = state.profile === profile && state.model;
    const signature = graphSignature(model);
    const structureChanged = !sameAgent || signature !== state.signature;
    if (!sameAgent) { state.autoFit = true; state.savedView = null; state.userView = null; state.largeMapOK = false; }
    if (structureChanged && graph && sameAgent) state.savedView = state.autoFit ? null : graph.view();
    state.model = model;
    state.signature = signature;
    state.profile = profile;
    state.loadedAt = new Date();
    state.error = null;
    state.stale = false;
    state.errors = [];
    state.order = listOrder(model);
    // Same nodes and links (a quiet re-read): keep the drawn map, its zoom and its selection as they are.
    if (structureChanged) dropGraph();
    else if (graph) graphModel = model;
    frame.setFreshness(state.loadedAt);
    frame.setSubtitle(t('subtitle', { agent: profile }));
    if (state.pendingSelect) {
      state.selected = model.byId.has(state.pendingSelect) ? state.pendingSelect : state.selected;
      state.pendingSelect = null;
    }
    const before = state.selected;
    state.selected = reselectId(model, state.selected, { positional: Boolean(before && state.editedId === before) });
    state.editedId = null;
    render();
    if (state.selected) openInspector(model.byId.get(state.selected), { refresh: true });
    else if (before) closeInspector();             // the item went away (archived, deleted, changed elsewhere)
  }

  // ---- render -------------------------------------------------------------------------------------------------------
  function dropGraph() {
    graph?.destroy();
    graph = null;
    graphModel = null;
  }

  function nodeAria(node) {
    if (node.kind === 'memory') return t('nodeLabelMemory', { name: shortLabel(node.label, 70), file: node.source === 'profile' ? t('fileProfile') : t('fileMemory') });
    return t('nodeLabelSkill', { name: node.label, category: categoryTitle(node.category), uses: t('usesShort', { count: node.useCount }) });
  }

  function ensureGraph() {
    if (graph && graphModel === state.model) return;
    dropGraph();
    const model = state.model;
    const started = now();
    const layout = computeLayout(model);
    state.layoutMs = layout.ms;
    state.layout = layout;
    graph = createGraphView(canvasHost, {
      model,
      layout,
      order: state.order,
      labels: { canvas: t('canvasLabel', { agent: state.profile }), node: nodeAria, arc: (source) => (source === 'profile' ? t('arcProfile') : t('arcMemory')) },
      reducedMotion,
      initialView: state.savedView,
      autoFit: () => state.autoFit,
      onSelect: (id) => select(id, { open: true }),
      onOpen: (id) => select(id, { open: true, focus: true }),
      onInteract: () => { state.autoFit = false; },
    });
    graphModel = model;
    state.savedView = null;
    state.drawMs = Math.round(now() - started - layout.ms);
  }

  function render() {
    const model = state.model;
    if (!model) return;
    syncToolbar();
    if (model.empty) {
      dropGraph();
      list = null;
      closeInspector();
      showState(kit.emptyState({
        icon: 'memory',
        title: t('emptyTitle'),
        message: t('emptyMessage'),
        actions: [{ label: t('emptyOpenSkills'), kind: 'secondary', onClick: () => { void ctx.router?.go?.('skills'); } }],
      }));
      return;
    }
    statePane.hidden = true;
    const visible = visibleSet(model, state.filter);
    const matches = searchMatches(model, state.query, visible);
    if (effectiveView() === 'graph') {
      listWrap.hidden = true;
      stage.hidden = false;
      ensureGraph();
      graph.setVisible(visible);
      graph.setMatches(matches);
      graph.setSelected(state.selected);
      list = null;
      listWrap.replaceChildren();
    } else {
      stage.hidden = true;
      listWrap.hidden = false;
      const large = model.counts.nodes > LARGE_GRAPH && !state.userView ? { count: model.counts.nodes, onShowMap: () => showLargeMap() } : null;
      list = renderListView({ kit, t, fmt, model, visible, matches, query: state.query, selectedId: state.selected, onOpen: (id) => select(id, { open: true }), large });
      listWrap.replaceChildren(list.el);
    }
    renderSummary(visible, matches);
  }

  function renderSummary(visible, matches) {
    const counts = summaryCounts(state.model, visible);
    const parts = [];
    if (counts.skills) parts.push(`${t('summarySkills', { count: counts.skills })} ${t('summaryCategories', { count: counts.categories })}`);
    if (counts.memories) parts.push(t('summaryMemories', { count: counts.memories }));
    if (matches) parts.push(matches.size ? t('summaryMatches', { count: matches.size }) : t('summaryNoMatches'));
    summaryText.textContent = parts.length ? parts.join(' · ') : t('summaryNothingShown');
    const showAll = !visible.size || (matches && !matches.size);
    summaryAction.replaceChildren(...(showAll ? [kit.button({ label: t('showAll'), kind: 'plain', size: 'small', onClick: () => { search.clear(); setFilter('all'); } }).el] : []));
    summary.classList.toggle('is-empty', !visible.size);
  }

  function showLargeMap() {
    state.largeMapOK = true;
    state.userView = 'graph';
    showLoading(t('loadingMap'));
    setTimeout(() => { if (state.model) render(); }, 30);
  }

  function toggleView() {
    if (!state.model || state.model.empty) return;
    const next = effectiveView() === 'graph' ? 'list' : 'graph';
    if (next === 'graph' && state.model.counts.nodes > LARGE_GRAPH && !graph) { showLargeMap(); return; }
    state.userView = next;
    render();
    if (next === 'list') setTimeout(() => list?.focusSelected?.(), 30);
  }

  function setFilter(id) {
    const next = FILTERS.includes(id) ? id : 'all';
    if (next === state.filter) { syncToolbar(); return; }
    state.filter = next;
    if (state.selected && state.model && !visibleSet(state.model, next).has(state.selected)) select(null);
    render();
    if (graph && effectiveView() === 'graph' && state.autoFit) graph.fit();
  }

  function setQuery(text) {
    state.query = String(text || '');
    if (!state.model) return;
    render();
  }

  function jumpToMatch() {
    if (!state.model) return;
    const visible = visibleSet(state.model, state.filter);
    const matches = searchMatches(state.model, state.query, visible);
    if (!matches || !matches.size) return;
    const ordered = state.order.filter((id) => matches.has(id));
    const at = ordered.indexOf(state.selected);
    const next = ordered[(at + 1) % ordered.length];
    select(next, { open: true, center: true });
  }

  // ---- selection and inspector ---------------------------------------------------------------------------------
  function closeInspector() {
    if (inspector.isOpen()) inspector.close();
  }

  function inspectorClosed() {
    if (!state.selected) return;
    state.selected = null;
    graph?.setSelected(null);
    list?.setSelected(null);
  }

  function select(id, { open = true, center = false, focus = false } = {}) {
    const node = id ? state.model?.byId.get(id) : null;
    if (!node) {
      state.selected = null;
      graph?.setSelected(null);
      list?.setSelected(null);
      closeInspector();
      return;
    }
    if (!visibleSet(state.model, state.filter).has(id)) { state.filter = 'all'; render(); }
    state.selected = id;
    graph?.setSelected(id);
    list?.setSelected(id);
    if (open) openInspector(node, { focus });
    if (graph && effectiveView() === 'graph') {
      if (center) graph.centerOn(id); else graph.ensureVisible(id);
    }
  }

  function swatch(node, big = false) {
    if (node.kind === 'memory') return h('span', { class: `hs-mg-swatch is-memory is-src-${node.source}${big ? ' is-big' : ''}`, attrs: { 'aria-hidden': 'true' } });
    return h('span', { class: `hs-mg-swatch is-skill c${paletteIndex(node.category)}${node.pinned ? ' is-pinned' : ''}${node.state === 'stale' || node.state === 'archived' ? ' is-stale' : ''}${big ? ' is-big' : ''}`, attrs: { 'aria-hidden': 'true' } });
  }

  function relationRows(nodes) {
    return nodes.map((other) => kit.row({
      id: other.id,
      leading: swatch(other),
      title: other.kind === 'memory' ? shortLabel(other.label, 60) : other.label,
      subtitle: other.kind === 'memory' ? (other.source === 'profile' ? t('fileProfile') : t('fileMemory')) : categoryTitle(other.category),
      accessory: 'chevron',
      onOpen: () => select(other.id, { open: true, center: true }),
    }));
  }

  function writeButtons(node) {
    const offline = ctx.api.status?.() === 'down';
    const edit = kit.button({ label: t('edit'), icon: 'edit', kind: 'secondary', onClick: () => { void doEdit(node); } });
    const second = node.kind === 'memory'
      ? kit.button({ label: t('deleteMemory'), icon: 'trash', kind: 'destructive', onClick: () => { void doDelete(node); } })
      : kit.button({ label: t('archive'), icon: 'archive', kind: 'secondary', onClick: () => { void doArchive(node); } });
    if (node.kind === 'skill' && node.pinned) second.setDisabled(true, t('pinnedNoArchive', { name: node.id }));
    if (offline) { edit.setDisabled(true, c('offlineBanner')); second.setDisabled(true, c('offlineBanner')); }
    kit.disableForReadOnly(edit);
    kit.disableForReadOnly(second);
    return [edit, second];
  }

  function openInspector(node, { focus = false, refresh = false } = {}) {
    if (!node) return;
    const token = ++nodeToken;
    const model = state.model;
    const isMemory = node.kind === 'memory';
    const badges = [];
    if (node.pinned) badges.push(kit.badge({ text: t('badgePinned'), tone: 'accent' }));
    if (node.state === 'stale') badges.push(kit.badge({ text: t('badgeStale'), tone: 'warn' }));
    if (node.state === 'archived') badges.push(kit.badge({ text: t('badgeArchived'), tone: 'neutral' }));
    const byline = isMemory
      ? `${t('kindMemory')} · ${node.source === 'profile' ? t('fileProfile') : t('fileMemory')}`
      : `${t('kindSkill')} · ${t(originKey(node.createdBy))}`;
    const description = h('p', { class: 'hs-mg-insp-desc', hidden: true });
    const head = h('div', { class: 'hs-mg-insp-head' }, swatch(node, true),
      h('div', { class: 'hs-mg-insp-titles' },
        h('h3', { class: 'hs-mg-insp-name', text: node.label }),
        h('p', { class: 'hs-mg-insp-byline', text: byline }),
        badges.length ? h('div', { class: 'hs-mg-insp-badges' }, ...badges) : null));
    const actions = h('div', { class: 'hs-mg-insp-actions' }, ...writeButtons(node).map((btn) => btn.el),
      ctx.readOnly ? h('p', { class: 'hs-mg-insp-note', text: c('readOnlyReason') }) : null);

    const kv = [];
    if (isMemory) {
      kv.push(kit.row({ id: 'file', kv: true, title: t('rowFile'), meta: node.source === 'profile' ? t('keptInProfile') : t('keptInMemory') }));
      if (node.timestamp) kv.push(kit.row({ id: 'saved', kv: true, title: t('rowSaved'), meta: h('span', { title: fmt.dateTime(node.timestamp, { style: 'medium' }), text: fmt.relTime(node.timestamp) }) }));
    } else {
      kv.push(kit.row({ id: 'category', kv: true, title: t('rowCategory'), meta: categoryTitle(node.category) }));
      kv.push(kit.row({ id: 'uses', kv: true, title: t('rowUses'), meta: node.useCount ? t('usesCount', { count: node.useCount }) : t('usesNone') }));
      kv.push(kit.row({ id: 'last', kv: true, title: t('rowLastActive'), meta: node.timestamp ? h('span', { title: fmt.dateTime(node.timestamp, { style: 'medium' }), text: fmt.relTime(node.timestamp) }) : t('never') }));
      kv.push(kit.row({ id: 'origin', kv: true, title: t('rowMadeBy'), meta: t(originKey(node.createdBy)) }));
      if (node.state !== 'active') kv.push(kit.row({ id: 'state', kv: true, title: t('rowState'), meta: node.state === 'stale' ? t('stateStale') : node.state === 'archived' ? t('stateArchived') : node.state }));
    }
    const rel = relationsOf(model, node.id);
    const groups = [kit.insetGroup({ rows: kv }).el];
    if (rel.related.length) groups.push(kit.insetGroup({ title: t('relatedTitle'), count: rel.related.length, rows: relationRows(rel.related) }).el);
    if (rel.mentions.length) groups.push(kit.insetGroup({ title: t('mentionsTitle'), count: rel.mentions.length, rows: relationRows(rel.mentions) }).el);
    if (rel.mentionedBy.length) groups.push(kit.insetGroup({ title: t('mentionedByTitle'), count: rel.mentionedBy.length, rows: relationRows(rel.mentionedBy) }).el);

    const docBody = h('div', { class: 'hs-mg-doc-body' });
    const doc = h('section', { class: 'hs-mg-doc' }, h('h4', { class: 'hs-mg-doc-title', text: isMemory ? t('docMemory') : t('docSkill') }), docBody);
    const card = isMemory ? model.cards.get(node.id) : null;
    if (card?.body) docBody.replaceChildren(h('p', { class: 'hs-mg-memory-text', text: card.body }));
    else docBody.replaceChildren(kit.skeleton({ kind: 'mono', count: 6 }));
    const body = h('div', { class: 'hs-mg-insp' }, head, description, actions, ...groups, doc);
    const title = isMemory ? shortLabel(node.label, 40) : node.label;
    if (ctx.inspector) inspector.open(body, { title, onClose: () => inspectorClosed() });
    else inspector.open(body, { title });
    if (focus) setTimeout(() => actions.querySelector('button:not(:disabled)')?.focus?.({ preventScroll: true }), 40);
    void loadNodeText(node, token, docBody, refresh, description);
  }

  async function loadNodeText(node, token, docBody, quiet, description = null) {
    const profile = state.profile;
    try {
      const res = await ctx.api.rest('/api/learning/node', { profile, query: { id: node.id } });
      if (token !== nodeToken || !docBody.isConnected) return;
      const content = String(res?.content ?? '');
      if (node.kind === 'memory') docBody.replaceChildren(h('p', { class: 'hs-mg-memory-text', text: content }));
      else {
        docBody.replaceChildren(kit.markdown(content, { stripFrontmatter: true }));
        const text = frontmatterDescription(content);
        if (description && text) { description.textContent = text; description.hidden = false; }
      }
    } catch (error) {
      if (token !== nodeToken || !docBody.isConnected || isAbort(error)) return;
      const message = String(error?.fullMessage ?? error?.message ?? '');
      if (error?.kind === 'not_found' && isStaleMessage(message)) {
        docBody.replaceChildren(kit.infoCallout({ tone: 'warn', text: t('docStale'), action: { label: t('refreshMap'), kind: 'secondary', onClick: () => { void load({ quiet: true, reason: 'stale' }); } } }));
      } else if (node.kind === 'memory' && docBody.querySelector('.hs-mg-memory-text') && quiet) {
        /* keep the card text we already show */
      } else {
        docBody.replaceChildren(kit.errorState({ error: Object.assign(error, { message }), onRetry: () => { void loadNodeText(node, token, docBody, false, description); } }));
      }
    }
  }

  // ---- writes ---------------------------------------------------------------------------------------------------------
  const env = {
    ctx, kit, t, c, fmt,
    profile: () => state.profile || ctx.scope.get(),
    model: () => state.model,
    limits: () => { try { return ctx.host?.limits?.() || null; } catch { return null; } },
    afterWrite: (what) => afterWrite(what, false),
    reload: () => { void load({ quiet: true, reason: 'stale' }); },
  };

  function afterWrite(what, hostNotified) {
    if (!hostNotified) { try { ctx.host?.changed?.(what); } catch (error) { console.warn('Capiz memory graph: host.changed failed', error); } }
    scheduleReload(RELOAD_AFTER_WRITE_MS);
  }

  async function doEdit(node) {
    if (ctx.readOnly) return;
    if (node.kind === 'memory') {
      const viaHost = typeof ctx.host?.editMemory === 'function';
      const ok = viaHost ? await ctx.host.editMemory(node.id, {}) : await editMemoryFallback(env, node);
      if (ok) { state.editedId = node.id; afterWrite('memory', viaHost); }
    } else if (await editSkill(env, node)) {
      afterWrite('skills', false);
    }
  }

  async function doDelete(node) {
    if (ctx.readOnly || node.kind !== 'memory') return;
    const viaHost = typeof ctx.host?.deleteMemory === 'function';
    const ok = viaHost ? await ctx.host.deleteMemory(node.id, { title: shortLabel(node.label, 60) }) : await deleteMemoryFallback(env, node);
    if (ok) { if (state.selected === node.id) select(null); afterWrite('memory', viaHost); }
  }

  async function doArchive(node) {
    if (ctx.readOnly || node.kind !== 'skill') return;
    if (await archiveSkill(env, node)) { if (state.selected === node.id) select(null); afterWrite('skills', false); }
  }

  // ---- events -----------------------------------------------------------------------------------------------------------
  const on = (type, fn) => { const off = ctx.events?.on?.(type, fn); if (typeof off === 'function') offs.push(off); };
  on('skills.changed', () => {
    if (state.visible) scheduleReload(SKILLS_EVENT_MS);
    else state.stale = true;
  });
  on('sessions.changed', (event) => {
    const payload = event?.payload && typeof event.payload === 'object' ? event.payload : event;
    const names = new Set([
      ...(Array.isArray(payload?.profiles) ? payload.profiles : []),
      ...(Array.isArray(payload?.changes) ? payload.changes.map((change) => change?.profile) : []),
    ].filter((name) => typeof name === 'string'));
    if (names.size && !names.has(state.profile || ctx.scope.get())) return;
    if (state.visible) scheduleReload(SESSIONS_EVENT_MS);
    else state.stale = true;
  });
  if (typeof ctx.host?.onChanged === 'function') {
    const off = ctx.host.onChanged(() => {
      if (state.visible) scheduleReload(RELOAD_AFTER_WRITE_MS);
      else state.stale = true;
    });
    if (typeof off === 'function') offs.push(off);
  }
  const offStatus = ctx.api.onStatus?.(() => { if (state.visible) rerender(); });
  if (typeof offStatus === 'function') offs.push(offStatus);

  // The frame's overflow-hidden containers must never scroll: WebKit scrolls them to reveal a focused map node (Tab),
  // which would slide the whole page and the inspector sideways. Watch them while the map is shown.
  let unscrollTargets = [];
  const resetScroll = (event) => {
    const el = event.currentTarget;
    if (el.scrollLeft || el.scrollTop) { el.scrollLeft = 0; el.scrollTop = 0; }
  };
  function keepUnscrolled(on) {
    for (const el of unscrollTargets) el.removeEventListener('scroll', resetScroll);
    unscrollTargets = on ? [frame.main, frame.body, root, stage, canvasHost].filter((el) => el instanceof Element) : [];
    for (const el of unscrollTargets) {
      el.addEventListener('scroll', resetScroll, { passive: true });
      if (el.scrollLeft || el.scrollTop) { el.scrollLeft = 0; el.scrollTop = 0; }
    }
  }

  function rerender() {
    root.classList.toggle('is-offline', ctx.api.status?.() === 'down');
    if (state.selected && state.model && inspector.isOpen()) openInspector(state.model.byId.get(state.selected), { refresh: true });
  }

  // ---- handle ------------------------------------------------------------------------------------------------------------
  return {
    async show({ params = {}, reason } = {}) {
      state.visible = true;
      ensureStylesheet();
      keepUnscrolled(true);
      if (!ctx.inspector) frame.setLayout?.('l4');
      newReady();
      setChrome();
      root.classList.toggle('is-offline', ctx.api.status?.() === 'down');
      const wanted = params && (params.id || params.select);
      if (wanted) state.pendingSelect = String(wanted);
      const profile = ctx.scope.get();
      if (!state.model || state.profile !== profile) {
        if (state.profile !== profile) { state.selected = null; closeInspector(); }
        await load({ quiet: false, reason: reason || 'open' });
      } else if (state.stale || !state.loadedAt || Date.now() - state.loadedAt.getTime() > STALE_MS) {
        render();
        await load({ quiet: true, reason: 'stale' });
      } else {
        render();
        if (state.pendingSelect) { const id = state.pendingSelect; state.pendingSelect = null; select(id, { open: true, center: true }); }
        settleReady();
      }
    },
    hide() {
      state.visible = false;
      keepUnscrolled(false);
      clearTimeout(reloadTimer);
      if (reloadTimer) state.stale = true;
      reloadTimer = 0;
      try { controller?.abort(); } catch { /* ignore */ }
      if (!readySettled && !state.model) state.stale = true;
      graph?.setHover(null);
      if (ownInspector) closeInspector();
    },
    async refresh({ reason = 'manual' } = {}) {
      newReady();
      await load({ quiet: Boolean(state.model && state.profile === ctx.scope.get()), reason });
    },
    get ready() { return ready; },
    get at() { return state.loadedAt ? state.loadedAt.getTime() : 0; },
    markStale() { state.stale = true; },
    onScope() {
      state.selected = null;
      state.pendingSelect = null;
      if (ownInspector) closeInspector();
    },
    rerender,
    overflow() {
      const graphView = effectiveView() === 'graph' && Boolean(state.model && !state.model.empty);
      return [
        { id: 'refresh', title: t('menuRefresh') },
        { separator: true },
        { id: 'zoom-in', title: t('menuZoomIn'), enabled: graphView },
        { id: 'zoom-out', title: t('menuZoomOut'), enabled: graphView },
        { id: 'fit', title: t('menuFit'), enabled: graphView },
        { separator: true },
        { id: 'toggle-view', title: effectiveView() === 'graph' ? t('menuList') : t('menuGraph'), enabled: Boolean(state.model && !state.model.empty) },
      ];
    },
    onOverflow(id) {
      if (id === 'refresh') void load({ quiet: Boolean(state.model), reason: 'manual' });
      else if (id === 'zoom-in') { state.autoFit = false; graph?.zoomIn(); }
      else if (id === 'zoom-out') { state.autoFit = false; graph?.zoomOut(); }
      else if (id === 'fit') { state.autoFit = true; graph?.fit(); }
      else if (id === 'toggle-view') toggleView();
    },
    debugState() {
      const model = state.model;
      const visible = model ? visibleSet(model, state.filter) : new Set();
      const matches = model ? searchMatches(model, state.query, visible) : null;
      return {
        profile: state.profile || ctx.scope.get(),
        tab: 'graph',
        loaded: Boolean(model),
        view: model ? (model.empty ? 'empty' : effectiveView()) : (state.error ? 'error' : 'loading'),
        counts: model ? { ...model.counts, visible: visible.size, matches: matches ? matches.size : null, drawn: graph?.nodeCount?.() ?? 0 } : {},
        filter: state.filter,
        query: state.query,
        selected: state.selected,
        inspector: inspector.isOpen(),
        zoom: graph ? Math.round(graph.view().k * 1000) / 1000 : null,
        timings: { loadMs: state.loadMs, layoutMs: state.layoutMs, drawMs: state.drawMs },
        loads: state.loads,
        stale: state.stale,
        errors: state.errors.slice(),
        readOnlySkipped: [],
      };
    },
    unmount() {
      keepUnscrolled(false);
      clearTimeout(reloadTimer);
      try { controller?.abort(); } catch { /* ignore */ }
      for (const off of offs.splice(0)) { try { off(); } catch { /* ignore */ } }
      if (ownInspector) closeInspector();
      dropGraph();
      root.replaceChildren();
      root.classList.remove('hs-mg-pane', 'is-offline');
      settleReady();
    },
  };
}
