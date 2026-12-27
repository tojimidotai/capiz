// Capiz › System › Usage (DESIGN §6.13, research §3). Reads (Tier A):
//   GET /api/analytics/usage?days=7|30|90&profile=<agent>   totals, daily rows (missing days filled here), by_model,
//                                                            by_task, top skills, top tools
//   GET /api/analytics/models?days=&profile=                 per model + provider cards (context window, abilities)
//   RPC insights.get {days, profile}                         the "N chats, M messages" line (cheap, read-only)
// Nulls are read as 0 (an empty window sends null token sums). No usage.bars (outbound token refresh, §0.11).
// Refreshes on period change, ⌘R, and sessions.changed (debounced 30 s, only while visible).

import { isAbort } from '../../api.mjs';
import { getLocale } from '../../i18n.mjs';
import { PERIODS, normalisePeriod, fillDays, usageTotals, modelRows, taskRows, topLists, TASK_KEYS, tidyName } from './model.mjs';
import { barGeometry, svgChart } from './charts.mjs';

const SESSIONS_DEBOUNCE_MS = 30_000;

export async function mountUsage(root, env) {
  const { kit, t, fmt, api } = env;
  const h = kit.h;
  const state = {
    period: normalisePeriod(await env.store.get('usage.period', 30).catch(() => 30)),
    mode: 'tokens',
    showTable: false,
    usage: null,
    usagePeriod: null,
    models: null,
    insights: null,
    error: null,
    modelsError: null,
    loaded: false,
    loading: false,
    visible: false,
    profile: '',
    token: 0,
    at: 0,
    stale: false,
  };
  let resolveReady;
  let ready = new Promise((resolve) => { resolveReady = resolve; });
  const markReady = () => resolveReady?.();
  let sessionsTimer = 0;
  let resizeObserver = null;
  let chartBox = null;
  let tooltip = null;

  const body = h('div', { class: 'hs-sys-usage' });
  root.append(body);

  const periodControl = kit.segmented({
    items: PERIODS.map((days) => ({ id: String(days), title: t('periodDays', { count: days }) })),
    value: String(state.period),
    role: 'radiogroup',
    ariaLabel: t('periodLabel'),
    onChange: (id) => {
      state.period = normalisePeriod(id);
      void env.store.set('usage.period', state.period).catch(() => {});
      void load();
    },
  });

  function setChrome() {
    if (!state.visible) return;
    env.frame.setToolbar([env.agentPicker?.(), periodControl].filter(Boolean));
  }

  // ---------- reads ----------
  async function load({ quiet = false } = {}) {
    const token = ++state.token;
    const profile = env.profile();
    if (state.profile !== profile) {
      state.profile = profile;
      state.usage = null; state.usagePeriod = null; state.models = null; state.insights = null; state.loaded = false; state.error = null;
    }
    state.loading = true;
    if (!state.loaded && !quiet) body.replaceChildren(kit.skeleton({ kind: 'chart', count: 1 }), kit.skeleton({ kind: 'rows', count: 4 }));
    else if (state.visible) env.frame.setFreshness('updating');
    const days = state.period;
    const signal = env.signal();
    const [usageR, modelsR, insightsR] = await Promise.allSettled([
      api.rest('/api/analytics/usage', { profile, query: { days }, signal, timeoutMs: 20_000 }),
      api.rest('/api/analytics/models', { profile, query: { days }, signal, timeoutMs: 20_000 }),
      api.rpc('insights.get', { days }, { profile, signal, timeoutMs: 15_000 }),
    ]);
    if (token !== state.token) return;
    state.loading = false;
    if ([usageR, modelsR].some((r) => r.status === 'rejected' && isAbort(r.reason))) { state.stale = true; markReady(); return; }
    if (usageR.status === 'fulfilled') {
      state.usage = usageR.value;
      state.usagePeriod = days;
      state.error = null;
      state.models = modelsR.status === 'fulfilled' ? modelsR.value : null;
      state.modelsError = modelsR.status === 'rejected' ? modelsR.reason : null;
      state.insights = insightsR.status === 'fulfilled' ? insightsR.value : null;
    } else {
      // w4check: keep the figures on screen only when they are for the period now chosen; otherwise a failed
      // 7-day read showed the 30-day tiles under a 7-day summary, chart and models card. Show the error state then.
      state.error = usageR.reason;
      if (state.usagePeriod !== days) { state.usage = null; state.usagePeriod = null; state.models = null; state.insights = null; state.modelsError = null; }
    }
    state.loaded = true;
    state.at = Date.now();
    state.stale = false;
    render();
    if (state.visible) env.frame.setFreshness(state.error ? null : new Date());
    markReady();
  }

  // ---------- rendering ----------
  const money = (value) => {
    const v = Number(value) || 0;
    try {
      return new Intl.NumberFormat(getLocale() || undefined, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: v > 0 && v < 0.01 ? 4 : 2 }).format(v);
    } catch {
      return `$${v.toFixed(2)}`;
    }
  };
  const tokens = (value) => fmt.compact(Number(value) || 0);
  const dayLabel = (day, style = 'short') => {
    const [y, m, d] = String(day).split('-').map(Number);
    if (!y) return day;
    const date = new Date(y, m - 1, d, 12);
    return new Intl.DateTimeFormat(getLocale() || undefined, style === 'long' ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' }).format(date);
  };
  const taskName = (task) => (TASK_KEYS[task] ? t(TASK_KEYS[task]) : tidyName(task));

  function tile(label, value, hint = '') {
    return h('div', { class: 'hs-sys-tile' },
      h('span', { class: 'hs-sys-tile-label', text: label }),
      h('span', { class: 'hs-sys-tile-value', text: value }),
      hint ? h('span', { class: 'hs-sys-tile-hint', text: hint }) : null);
  }

  function tiles(totals) {
    const list = [
      tile(t('kpiChats'), fmt.num(totals.sessions)),
      tile(t('kpiCalls'), fmt.num(totals.apiCalls)),
      tile(t('kpiInput'), tokens(totals.input), totals.cacheRead ? t('kpiCacheHint', { value: tokens(totals.cacheRead) }) : ''),
      tile(t('kpiOutput'), tokens(totals.output), totals.reasoning ? t('kpiReasoningHint', { value: tokens(totals.reasoning) }) : ''),
      tile(t('kpiCost'), money(totals.cost), t('kpiCostHint')),
    ];
    if (totals.actualCost > 0) list.push(tile(t('kpiActual'), money(totals.actualCost)));
    return h('div', { class: 'hs-sys-tiles', role: 'list' }, ...list.map((node) => { node.setAttribute('role', 'listitem'); return node; }));
  }

  function chartCard(slots) {
    const modeControl = kit.segmented({
      items: [{ id: 'tokens', title: t('chartTokens') }, { id: 'cost', title: t('chartCost') }],
      value: state.mode,
      role: 'radiogroup',
      ariaLabel: t('chartModeLabel'),
      onChange: (id) => { state.mode = id === 'cost' ? 'cost' : 'tokens'; renderChart(); },
    });
    const tableToggle = kit.button({ label: state.showTable ? t('hideTable') : t('showTable'), kind: 'plain', size: 'small', icon: 'list', onClick: () => { state.showTable = !state.showTable; render(); } });
    const legend = h('div', { class: 'hs-sys-legend', attrs: { 'aria-hidden': 'true' } });
    const plotHost = h('div', { class: 'hs-sys-chart' });
    chartBox = { plotHost, legend, slots };
    const head = h('div', { class: 'hs-sys-card-head' },
      h('h3', { class: 'hs-sys-card-title', text: state.mode === 'cost' ? t('chartTitleCost') : t('chartTitleTokens') }),
      h('div', { class: 'hs-sys-card-tools' }, modeControl.el, tableToggle.el));
    const card = h('section', { class: 'hs-sys-card is-chart' }, head, legend, plotHost);
    if (state.showTable) card.append(dataTable(slots));
    return card;
  }

  function renderChart() {
    if (!chartBox) return;
    const { plotHost, legend, slots } = chartBox;
    const title = plotHost.closest('.hs-sys-card')?.querySelector('.hs-sys-card-title');
    if (title) title.textContent = state.mode === 'cost' ? t('chartTitleCost') : t('chartTitleTokens');
    legend.replaceChildren(...(state.mode === 'cost'
      ? [h('span', { class: 'hs-sys-legend-item is-cost', text: t('legendCost') })]
      : [h('span', { class: 'hs-sys-legend-item is-input', text: t('legendInput') }), h('span', { class: 'hs-sys-legend-item is-output', text: t('legendOutput') })]));
    const width = Math.max(240, Math.round(plotHost.clientWidth || 640) - 52);
    const height = 180;
    const geometry = barGeometry(slots, { width, height, mode: state.mode, padLeft: 0, padRight: 0, padTop: 8, padBottom: 1, maxLabels: width < 420 ? 5 : 8 });
    tooltip = h('div', { class: 'hs-sys-tip', hidden: true, role: 'presentation' });
    const describe = (bar) => {
      const slot = slots[bar.index] || {};
      if (state.mode === 'cost') return t('barCost', { day: dayLabel(slot.day, 'long'), cost: money(slot.cost) });
      return t('barTokens', { day: dayLabel(slot.day, 'long'), input: fmt.num(slot.input), output: fmt.num(slot.output), chats: fmt.num(slot.sessions) });
    };
    const built = svgChart(globalThis.document, geometry, {
      formatValue: (v) => (state.mode === 'cost' ? money(v) : tokens(v)),
      formatDay: (day) => dayLabel(day),
      describe,
      label: state.mode === 'cost' ? t('chartTitleCost') : t('chartTitleTokens'),
      onFocusBar: (bar, node) => {
        if (!bar || !node) { tooltip.hidden = true; return; }
        const slot = slots[bar.index] || {};
        const lines = state.mode === 'cost'
          ? [h('strong', { text: dayLabel(slot.day, 'long') }), h('span', { text: t('tipCost', { cost: money(slot.cost) }) })]
          : [h('strong', { text: dayLabel(slot.day, 'long') }), h('span', { text: t('tipInput', { value: fmt.num(slot.input) }) }), h('span', { text: t('tipOutput', { value: fmt.num(slot.output) }) }), h('span', { text: t('tipChats', { count: slot.sessions }) })];
        tooltip.replaceChildren(...lines);
        tooltip.hidden = false;
        const box = plot.getBoundingClientRect();
        const rect = node.getBoundingClientRect();
        const left = Math.max(0, Math.min(box.width - 150, rect.left - box.left + rect.width / 2 - 75));
        tooltip.style.left = `${left}px`;
        tooltip.style.top = '0px';
      },
    });
    const yAxis = h('div', { class: 'hs-sys-yaxis', attrs: { 'aria-hidden': 'true' } }, ...built.yLabels.map((label) => h('span', { text: label.text, style: { top: `${label.top}%` } })));
    const plot = h('div', { class: 'hs-sys-plot' }, built.svg, tooltip);
    const xAxis = h('div', { class: 'hs-sys-xaxis', attrs: { 'aria-hidden': 'true' } }, ...built.xLabels.map((label) => h('span', { text: label.text, style: { left: `${label.left}%` } })));
    plotHost.replaceChildren(h('div', { class: 'hs-sys-chart-grid-wrap' }, yAxis, plot, h('span'), xAxis));
  }

  function dataTable(slots) {
    const rows = slots.slice().reverse().map((slot) => h('tr', null,
      h('th', { attrs: { scope: 'row' }, text: dayLabel(slot.day, 'long') }),
      h('td', { text: fmt.num(slot.sessions) }),
      h('td', { text: fmt.num(slot.apiCalls) }),
      h('td', { text: fmt.num(slot.input) }),
      h('td', { text: fmt.num(slot.output) }),
      h('td', { text: money(slot.cost) })));
    return h('div', { class: 'hs-sys-table-wrap' }, h('table', { class: 'hs-sys-table' },
      h('caption', { text: t('tableCaption', { count: state.period }) }),
      h('thead', null, h('tr', null, ...['colDay', 'colChats', 'colCalls', 'colInput', 'colOutput', 'colCost'].map((key) => h('th', { attrs: { scope: 'col' }, text: t(key) })))),
      h('tbody', null, ...rows)));
  }

  function listCard(title, rows, emptyText) {
    const content = rows.length ? h('ol', { class: 'hs-sys-rank' }, ...rows) : h('p', { class: 'hs-sys-card-empty', text: emptyText });
    return h('section', { class: 'hs-sys-card' }, h('div', { class: 'hs-sys-card-head' }, h('h3', { class: 'hs-sys-card-title', text: title })), content);
  }

  function rankRow(name, value, share, extra = null, mono = false, tip = '') {
    return h('li', { class: 'hs-sys-rank-row' },
      h('div', { class: 'hs-sys-rank-top' }, h('span', { class: ['hs-sys-rank-name', mono && 'is-mono'], text: name, title: tip || undefined }), h('span', { class: 'hs-sys-rank-value', text: value })),
      extra ? h('div', { class: 'hs-sys-rank-extra' }, extra) : null,
      h('span', { class: 'hs-sys-rank-bar', attrs: { 'aria-hidden': 'true' } }, h('span', { style: { '--hs-sys-fill': String(Math.max(0.02, Math.min(1, share || 0))) } })));
  }

  function modelsCard() {
    const rows = modelRows(state.models, state.usage);
    const top = rows[0]?.tokens || 1;
    const items = rows.slice(0, 8).map((row) => {
      const bits = [row.provider, row.contextWindow ? t('contextWindow', { value: fmt.compact(row.contextWindow) }) : '', row.sessions ? t('modelChats', { count: row.sessions }) : ''].filter(Boolean).join(' · ');
      const badges = [];
      if (row.tools) badges.push(kit.badge({ text: t('capTools') }));
      if (row.vision) badges.push(kit.badge({ text: t('capVision') }));
      if (row.reasoning) badges.push(kit.badge({ text: t('capReasoning') }));
      const extra = h('span', { class: 'hs-sys-rank-meta' }, h('span', { text: bits }), ...badges);
      // rev-ux-9: the friendly name the composer shows (the raw id is the tooltip).
      return rankRow(fmt.modelName?.(row.model) || row.model, t('tokensValue', { value: tokens(row.tokens) }), row.tokens / top, extra, false, row.model);
    });
    return listCard(t('cardModels'), items, t('noModels'));
  }

  function tasksCard() {
    const rows = taskRows(state.usage);
    const top = rows[0]?.tokens || 1;
    const items = rows.slice(0, 6).map((row) => rankRow(taskName(row.task), t('tokensValue', { value: tokens(row.tokens) }), row.tokens / top,
      h('span', { class: 'hs-sys-rank-meta', text: [row.cost ? money(row.cost) : '', row.models.map((id) => fmt.modelName?.(id) || id).join(', ')].filter(Boolean).join(' · ') })));
    const card = listCard(t('cardTasks'), items, t('noTasks'));
    card.append(h('p', { class: 'hs-sys-card-foot', text: t('tasksFoot') }));
    return card;
  }

  function topCard() {
    const { skills, tools } = topLists(state.usage);
    const skillTop = skills[0]?.count || 1;
    const toolTop = tools[0]?.count || 1;
    const skillRows = skills.map((row) => rankRow(row.name, t('usesValue', { count: row.count }), row.count / skillTop, null, true));
    const toolRows = tools.map((row) => rankRow(row.name, t('usesValue', { count: row.count }), row.count / toolTop, null, true));
    return h('section', { class: 'hs-sys-card is-split' },
      h('div', null, h('div', { class: 'hs-sys-card-head' }, h('h3', { class: 'hs-sys-card-title', text: t('cardSkills') })), skillRows.length ? h('ol', { class: 'hs-sys-rank' }, ...skillRows) : h('p', { class: 'hs-sys-card-empty', text: t('noSkills') })),
      h('div', null, h('div', { class: 'hs-sys-card-head' }, h('h3', { class: 'hs-sys-card-title', text: t('cardTools') })), toolRows.length ? h('ol', { class: 'hs-sys-rank' }, ...toolRows) : h('p', { class: 'hs-sys-card-empty', text: t('noTools') })));
  }

  function summaryLine(totals) {
    const ins = state.insights;
    if (ins && Number.isFinite(Number(ins.sessions))) return t('summaryInsights', { agent: state.profile, count: Number(ins.sessions), messages: fmt.num(Number(ins.messages) || 0), days: state.period });
    return t('summary', { agent: state.profile, count: totals.sessions, days: state.period });
  }

  function render() {
    if (!state.loaded) return;
    if (state.error && !state.usage) {
      const message = state.error?.kind === 'unavailable' && /state\.db|store/i.test(String(state.error?.fullMessage ?? state.error?.message ?? '')) ? t('storeBroken') : '';
      body.replaceChildren(kit.errorState({ error: message ? Object.assign(new Error(message), { kind: state.error.kind }) : state.error, onRetry: () => { void load(); } }));
      return;
    }
    const totals = usageTotals(state.usage);
    const slots = fillDays(state.usage?.daily, state.period, new Date());
    const nodes = [h('p', { class: 'hs-sys-summary', text: summaryLine(totals) }), tiles(totals)];
    if (state.error) nodes.unshift(kit.infoCallout({ tone: 'warn', title: kit.errorTitle(state.error), text: t('staleUsage') }));
    if (totals.empty) {
      nodes.push(h('section', { class: 'hs-sys-card is-empty' }, kit.emptyState({ icon: 'bars', title: t('emptyTitle'), message: t('emptyMessage', { days: state.period }), actions: state.period < 90 ? [{ label: t('emptyLonger'), onClick: () => { periodControl.set('90'); state.period = 90; void env.store.set('usage.period', 90).catch(() => {}); void load(); } }] : [] })));
    } else {
      nodes.push(chartCard(slots));
      nodes.push(h('div', { class: 'hs-sys-cards' }, modelsCard(), tasksCard()));
      nodes.push(topCard());
    }
    body.replaceChildren(...nodes);
    if (!totals.empty) renderChart();
    if (!resizeObserver && typeof ResizeObserver === 'function') {
      let last = 0;
      resizeObserver = new ResizeObserver((entries) => {
        const width = Math.round(entries[0]?.contentRect?.width || 0);
        if (Math.abs(width - last) > 8) { last = width; if (chartBox?.plotHost?.isConnected) renderChart(); }
      });
      resizeObserver.observe(body);
    }
  }

  env.ctx.events.on('sessions.changed', () => {
    if (!state.visible || env.currentTab() !== 'usage') { state.stale = true; return; }
    clearTimeout(sessionsTimer);
    sessionsTimer = setTimeout(() => { if (state.visible) void load({ quiet: true }); }, SESSIONS_DEBOUNCE_MS);
  });

  return {
    async show({ params = {} } = {}) {
      state.visible = true;
      if (params.days) { state.period = normalisePeriod(params.days); periodControl.set(String(state.period)); }
      setChrome();
      const stale = state.stale || !state.loaded || state.profile !== env.profile() || Date.now() - state.at > 5 * 60_000 || Boolean(params.days);
      if (state.loaded && !stale) { render(); env.frame.setFreshness(new Date(state.at)); markReady(); return; }
      await load({ quiet: state.loaded && state.profile === env.profile() });
    },
    hide() { state.visible = false; clearTimeout(sessionsTimer); if (tooltip) tooltip.hidden = true; },
    async refresh() { await load({ quiet: true }); },
    onScope() { state.stale = true; },
    get at() { return state.at; },
    get ready() { return ready; },
    debugState() {
      const totals = state.usage ? usageTotals(state.usage) : null;
      return {
        tab: 'usage',
        loaded: state.loaded,
        period: state.period,
        mode: state.mode,
        table: state.showTable,
        counts: totals ? { days: fillDays(state.usage?.daily, state.period).length, dataDays: (state.usage?.daily || []).length, chats: totals.sessions, calls: totals.apiCalls, input: totals.input, output: totals.output, models: modelRows(state.models, state.usage).length, tasks: taskRows(state.usage).length, empty: totals.empty } : {},
        insights: state.insights,
        errors: [state.error?.kind, state.modelsError?.kind].filter(Boolean),
        readOnlySkipped: [],
      };
    },
    unmount() { clearTimeout(sessionsTimer); resizeObserver?.disconnect(); root.replaceChildren(); },
  };
}
