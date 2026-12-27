// Capiz › Local models › the model lists (DESIGN §6.16):
//   Models for this Mac — GET /api/local-models/catalog rows priced for this Mac (Tier B1: Hermes refreshes the list
//                         from raw.githubusercontent.com, so the read-only test shows its read-only state instead);
//   Also on this Mac    — staged models from /status that no catalog row claims (sideloads, Hugging Face builds);
//   Downloads           — Hugging Face downloads in progress or failed (they have no catalog row yet).
// Row actions (all writes, never in the read-only test): Download → POST /download {model_id} (family id: Hermes picks
// this Mac's build), Pause/Resume, Try again, Use for <agent>… → confirm → POST /activate?profile= {model_id},
// Eject → POST /eject, Delete… → confirm → DELETE /models/{id}. Rows update in place (no flicker while /status and
// /jobs poll), and the inspector shows one model's details.

export function createCatalog(env) {
  const { ctx, kit, t, model } = env;
  const h = kit.h;

  const downloadsEl = h('div', { class: 'hs-lm-section', dataset: { section: 'downloads' } });
  const catalogEl = h('div', { class: 'hs-lm-section', dataset: { section: 'catalog' }, id: 'hsLocalModelsCatalog' });
  const stagedEl = h('div', { class: 'hs-lm-section', dataset: { section: 'staged' } });
  const controllers = new Map();
  let structure = '';
  let selected = null;
  let inspSig = '';
  let lastItems = { catalog: [], staged: [], downloads: [] };

  // ---------- items ----------
  function agent() { return env.profile(); }

  function inUse(variantId) {
    const st = env.data.status;
    return Boolean(variantId && st && st.active_model_id && st.active_model_id === variantId);
  }

  function computeItems() {
    const st = env.data.status;
    const views = env.jobs.list();
    const dismissed = env.jobs.dismissed();
    const filters = env.filters();
    const catalog = env.data.catalog || [];
    const claimed = new Set();
    const catalogItems = [];
    for (const row of catalog) {
      const ids = [row.id, row.model_id, row.downloaded_model_id].filter(Boolean);
      ids.forEach((id) => claimed.add(String(id).toLowerCase()));
      const job = model.jobForModel(views, ids, { downloaded: Boolean(row.downloaded), dismissed });
      catalogItems.push({
        key: `c:${row.id}`, type: 'catalog', row, ids, job,
        variantId: row.downloaded_model_id || null,
        name: row.display_name || row.id,
        inUse: inUse(row.downloaded_model_id),
        fit: model.fitPill(row, st),
        res: model.residency(st, row.downloaded_model_id),
      });
    }
    const stagedItems = [];
    for (const m of model.stagedOnly(catalog, st)) {
      claimed.add(String(m.id).toLowerCase());
      const job = model.jobForModel(views, [m.id], { downloaded: true, dismissed });
      const split = model.splitModelId(m.id);
      stagedItems.push({
        key: `s:${m.id}`, type: 'staged', staged: m, ids: [m.id], job,
        variantId: m.id, name: split.name, quant: split.quant,
        inUse: inUse(m.id), fit: model.fitPill(null, st, { variantId: m.id }), res: model.residency(st, m.id),
      });
    }
    const downloadItems = views
      .filter((v) => v.isDownload && (v.active || (v.failed && !dismissed.has(v.id))) && !(v.modelId && claimed.has(v.modelId.toLowerCase())))
      .map((v) => {
        // Hub builds: "<model id> (from <repo>)"; catalog downloads (no catalog list in the read-only test):
        // "<display name> (<quant>)" (local_models.py 776, 1060).
        const target = model.splitTarget(v.target);
        if (target.repo) {
          const split = model.splitModelId(v.modelId || target.model);
          return { key: `d:${v.id}`, type: 'download', job: v, ids: [v.modelId], name: split.name || v.target || '', quant: split.quant, repo: target.repo };
        }
        const named = String(target.model || '').match(/^(.*) \(([^()]+)\)$/);
        return { key: `d:${v.id}`, type: 'download', job: v, ids: [v.modelId], name: named ? named[1] : (target.model || v.modelId || ''), quant: named ? named[2] : '', repo: '' };
      });
    const shownCatalog = catalogItems.filter((item) => model.catalogFilter(item.row, filters.show) && model.matchesSearch(item.row, filters.search));
    const shownStaged = stagedItems.filter((item) => model.matchesSearch({ id: item.variantId, display_name: item.name, quant: item.quant }, filters.search));
    lastItems = { catalog: catalogItems, staged: stagedItems, downloads: downloadItems };
    return { catalog: shownCatalog, staged: shownStaged, downloads: downloadItems, all: lastItems };
  }

  // ---------- small builders ----------
  function writeButton(opts) {
    const handle = kit.button({ size: 'small', kind: 'secondary', ...opts });
    if (ctx.readOnly) kit.disableForReadOnly(handle);
    return handle;
  }

  /** A progress block: compact text (percent · rate · time left) in rows, the full line in the inspector; the full
   *  line is always the tooltip and the accessible value. */
  function progressNode(job, { compact = true } = {}) {
    const fill = h('span', { class: 'hs-lm-bar-fill' });
    const bar = h('span', { class: ['hs-lm-bar', job.determinate ? null : 'is-indeterminate', job.paused ? 'is-paused' : null], attrs: { 'aria-hidden': 'true' } }, fill);
    const text = h('span', { class: 'hs-lm-progress-text' });
    const detail = compact ? null : h('span', { class: 'hs-lm-progress-detail' });
    const node = h('span', { class: ['hs-lm-progress', compact ? null : 'is-full'], role: 'progressbar', aria: { label: job.target || '' } }, detail, text, job.failed ? null : bar);
    const set = (view) => {
      const full = progressString(view, { compact: false });
      text.textContent = compact ? progressString(view, { compact: true }) : full;
      if (detail) {
        detail.textContent = view.active ? (view.detail || env.jobs.phaseText(view)) : '';
        detail.hidden = !detail.textContent;
      }
      node.title = full;
      // A failure's whole line (with its cause) is the accessible name, not only the model (integ-matrix-b).
      node.setAttribute('aria-label', view.failed ? full : (job.target || ''));
      if (view.determinate && !view.failed) {
        fill.style.width = `${Math.max(2, view.percent ?? 0)}%`;
        node.setAttribute('aria-valuenow', String(view.percent ?? 0));
        node.setAttribute('aria-valuemin', '0');
        node.setAttribute('aria-valuemax', '100');
      }
      node.setAttribute('aria-valuetext', full);
    };
    set(job);
    return { el: node, set };
  }

  function progressString(view, { compact = false } = {}) {
    const p = model.progressParts(view, { size: env.size, rate: env.rate });
    if (!p) return '';
    if (p.key === 'progressIndeterminate') return env.jobs.phaseText(view);
    if (p.key === 'progressFailed') return t('progressFailed', { error: env.message(view.error || view.detail || '') });
    const hasEta = p.params.eta !== null && p.params.eta !== undefined;
    if (view.running && view.phase && view.phase !== 'downloading' && view.phase !== 'downloading-runtime') {
      return `${env.jobs.phaseText(view)} ${view.determinate ? `· ${view.percent ?? 0}%` : ''}`.trim();
    }
    if (compact && p.key === 'progressPaused') return t('progressRowPaused', p.params);
    if (compact && (p.key === 'progressRateEta' || p.key === 'progressRate' || p.key === 'progressBytes')) {
      const eta = hasEta ? t('etaShort', { time: ctx.fmt.duration(model.roundEta(p.params.eta)) }) : '';
      if (p.key === 'progressRateEta') return t('progressRowRateEta', { ...p.params, eta });
      if (p.key === 'progressRate') return t('progressRowRate', p.params);
      return t('progressRowBytes', p.params);
    }
    return t(p.key, { ...p.params, eta: hasEta ? t('etaLeft', { time: ctx.fmt.duration(model.roundEta(p.params.eta)) }) : '' });
  }

  function fitNode(fit) {
    return kit.statusDot({ tone: fit.tone, pulse: fit.pulse, label: t(fit.key, fit.params) });
  }

  function titleNode(item) {
    const bits = [h('span', { class: 'hs-lm-row-name', text: item.name })];
    if (item.type === 'catalog' && item.row.recommended) {
      bits.push(h('span', { class: 'hs-lm-rec', title: t(model.recommendedKey(item.row.recommended_reason)) }, kit.icon('star', { size: 10 }), h('span', { text: t('recommended') })));
    }
    if (item.type === 'catalog' && item.row.vision) bits.push(kit.badge({ text: t('vision'), tone: 'neutral', title: t('visionHint') }));
    return h('span', { class: 'hs-lm-row-title' }, ...bits);
  }

  function subtitleText(item) {
    const parts = [];
    if (item.type === 'catalog') {
      const row = item.row;
      const quant = row.downloaded ? (row.downloaded_quant || row.quant) : row.quant;
      const sizeLabel = row.downloaded ? (env.size(model.stagedSize(env.data.status, row.downloaded_model_id)) || row.size_label) : row.size_label;
      if (quant && sizeLabel) parts.push(t('rowBuild', { quant, size: sizeLabel }));
      else if (sizeLabel) parts.push(t('rowSizeOnly', { size: sizeLabel }));
      if (item.inUse) parts.push(t('usedBy', { agent: agent() }));
      else if (row.description) parts.push(row.description);
    } else if (item.type === 'staged') {
      const size = env.size(item.staged.size_bytes) || item.staged.size_label || '';
      if (item.quant && size) parts.push(t('rowBuild', { quant: item.quant, size }));
      else if (size) parts.push(size);
      if (item.inUse) parts.push(t('usedBy', { agent: agent() }));
      else parts.push(item.variantId);
    } else {
      if (item.quant) parts.push(item.quant);
      if (item.repo) parts.push(t('fromRepo', { repo: item.repo }));
      else if (!item.quant && item.job.modelId) parts.push(item.job.modelId);
    }
    return parts.filter(Boolean).join(' · ');
  }

  /** Monogram initials from the family name only ("Kestrel 14B" → Ke, not K1). */
  function monoName(name) {
    return String(name || '').split(/[\s_-]+/)[0] || name;
  }

  function leadNode(item) {
    if (item.type === 'download') return h('span', { class: 'hs-k-row-glyph' }, kit.icon('download', { size: 15 }));
    return kit.monogram(monoName(item.name), { id: item.variantId || item.key, size: 24 });
  }

  // ---------- actions ----------
  function actionSig(item) {
    const job = item.job;
    if (job && job.active) return `busy:${job.kind}:${job.status}:${job.canPause}:${job.canResume}:${job.pausing}`;
    if (item.type === 'download') return `dl:${job?.status}`;
    if (item.type === 'catalog') {
      const act = model.rowAction(item.row, { job, engineInstalled: env.engineInstalled() });
      return `${act.kind}:${act.reason || ''}:${item.inUse}:${item.res.state}:${agent()}:${ctx.readOnly}`;
    }
    return `use:${item.inUse}:${item.res.state}:${agent()}:${ctx.readOnly}`;
  }

  function moreButton(item) {
    const more = kit.button({ size: 'small', kind: 'plain', icon: 'more', title: t('moreFor', { name: item.name }), ariaLabel: t('moreFor', { name: item.name }) });
    more.el.classList.add('hs-lm-more');
    more.el.addEventListener('click', (event) => {
      event.stopPropagation();
      void kit.showMenu(menuFor(currentItem(item.key) || item), more.el);
    });
    return more;
  }

  function actionNodes(item) {
    const job = item.job;
    const nodes = [];
    if (job && job.active) {
      if (job.isDownload || job.kind === 'quickstart') {
        if (job.canResume) nodes.push(writeButton({ label: t('resume'), icon: 'play', onClick: () => env.jobs.resume(job) }));
        else if (job.running && (job.canPause || job.pausing)) {
          const pauseBtn = writeButton({ label: job.pausing ? t('progressPausing') : t('pause'), icon: 'pause', onClick: () => env.jobs.pause(job) });
          if (job.pausing && !ctx.readOnly) pauseBtn.setDisabled(true, t('progressPausing'));
          nodes.push(pauseBtn);
        }
      }
      return nodes;
    }
    if (item.type === 'download') {
      if (job && job.failed) {
        nodes.push(writeButton({ label: t('retry'), icon: 'refresh', onClick: () => env.retryDownload(job) }));
        nodes.push(kit.button({ size: 'small', kind: 'plain', icon: 'close', title: t('dismiss'), ariaLabel: t('dismiss'), onClick: () => env.jobs.dismiss(job) }));
      }
      return nodes;
    }
    if (item.type === 'catalog') {
      const act = model.rowAction(item.row, { job, engineInstalled: env.engineInstalled() });
      if (act.kind === 'download' || act.kind === 'retry') {
        nodes.push(writeButton({
          label: act.kind === 'retry' ? t('retry') : t('download'),
          icon: act.kind === 'retry' ? 'refresh' : 'download',
          title: t('downloadTitle', { size: item.row.size_label || '' }),
          onClick: () => download(item),
        }));
        if (act.kind === 'retry') nodes.push(kit.button({ size: 'small', kind: 'plain', icon: 'close', title: t('dismiss'), ariaLabel: t('dismiss'), onClick: () => env.jobs.dismiss(job) }));
        return nodes;
      }
      if (act.kind === 'blocked') {
        const reason = act.reason === 'blockedEngine'
          ? (item.row.min_engine ? t('blockedEngine', { engine: item.row.min_engine }) : t('blockedEngineNoTag'))
          : t('blockedMemory');
        nodes.push(kit.button({ size: 'small', kind: 'secondary', label: t('download'), icon: 'download', disabled: true, disabledReason: reason }));
        return nodes;
      }
    }
    // On this Mac: Use for <agent>… (or "In use"), and More (eject, delete).
    if (item.inUse) nodes.push(kit.badge({ text: t('inUse'), tone: 'accent', title: t('usedByHint', { agent: agent() }) }));
    else {
      const use = writeButton({ label: t('useFor', { agent: agent() }), onClick: () => useFor(item) });
      if (!ctx.readOnly && !env.engineInstalled()) use.setDisabled(true, t('useNeedsEngine'));
      nodes.push(use);
    }
    if (item.res.state === 'loaded') nodes.push(writeButton({ label: t('eject'), icon: 'local-models:eject', title: t('ejectTitle'), onClick: () => eject(item) }));
    nodes.push(moreButton(item));
    return nodes;
  }

  function menuFor(item) {
    if (!item) return [];
    const ro = ctx.readOnly;
    const list = [{ id: 'details', title: t('menuDetails'), onSelect: () => select(item.key) }];
    const job = item.job;
    if (item.type === 'download') return list;
    const onMac = item.type === 'staged' || (item.type === 'catalog' && item.row.downloaded);
    if (!onMac) {
      const act = model.rowAction(item.row, { job, engineInstalled: env.engineInstalled() });
      list.push({ separator: true }, { id: 'download', title: t('menuDownload'), enabled: !ro && (act.kind === 'download' || act.kind === 'retry'), onSelect: () => download(item) });
      return list;
    }
    list.push({ separator: true });
    list.push({ id: 'use', title: t('menuUse', { agent: agent() }), enabled: !ro && !item.inUse && env.engineInstalled() && !(job && job.active), onSelect: () => useFor(item) });
    if (item.res.state === 'loaded') list.push({ id: 'eject', title: t('menuEject'), enabled: !ro, onSelect: () => eject(item) });
    list.push({ separator: true }, { id: 'delete', title: t('menuDelete'), enabled: !ro && !(job && job.active), onSelect: () => remove(item) });
    return list;
  }

  // ---------- writes ----------
  async function download(item) {
    if (ctx.readOnly) return;
    const id = item.type === 'catalog' ? item.row.id : (item.job?.modelId || item.variantId);
    try {
      const res = await ctx.api.rest('/api/local-models/download', { method: 'POST', body: { model_id: id } });
      if (res?.already_downloaded) ctx.toast({ kind: 'info', title: t('alreadyDownloadedToast', { name: item.name }) });
      else if (res?.job_id) {
        env.jobs.track(res.job_id, { name: item.name, kind: 'model-download' });
        ctx.toast({ kind: 'info', title: t('downloadStartedToast', { name: item.name }), detail: env.contacts('models') });
      }
    } catch (error) {
      if (!env.isAbort(error)) env.toastError(error);
    }
    env.refreshSoon({ catalog: true });
  }

  async function useFor(item) {
    if (ctx.readOnly || !item.variantId) return;
    const name = item.name;
    const engine = env.engineInstalled();
    const quant = item.quant || item.row?.downloaded_quant || '';
    const label = quant ? `${name} (${quant})` : name;
    // rev-ux-7: the page is machine-wide; the sheet's Agent pop-up picks who gets the model (the scope's agent first).
    let who = agent();
    const h = kit.h;
    const message = h('p', { class: 'hs-k-confirm-message' });
    const picker = kit.popup({
      label: ctx.common('scopeLabel'),
      items: ctx.api.profiles().map((profile) => ({ id: profile, title: profile })),
      value: who,
      icon: 'person',
      ariaLabel: ctx.common('scopeLabel'),
      countsAsFilter: false,
      onChange: (id) => { who = String(id || who); renderWho(); },
    });
    function renderWho() {
      message.textContent = t('useMessage', { name: label, agent: who });
      sheet?.setTitle(t('useTitle', { name, agent: who }));
      sheet?.setActionLabel('confirm', t('useConfirm', { agent: who }));
    }
    let sheet = null;
    sheet = kit.sheet({
      title: t('useTitle', { name, agent: who }),
      size: 'small',
      role: 'alertdialog',
      body: [message, h('div', { class: 'hs-lm-use-agent' }, picker.el),
        h('ul', { class: 'hs-k-confirm-bullets' }, ...[t('useBulletApply'), engine ? t('useBulletServer') : t('useBulletNoEngine')].map((text) => h('li', { text })))],
      actions: [
        { id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' },
        { id: 'confirm', label: t('useConfirm', { agent: who }), kind: 'primary', isDefault: true },
      ],
    });
    sheet.el.classList.add('is-confirm');
    renderWho();
    const ok = (await sheet.result) === 'confirm';
    if (!ok) return;
    if (who !== agent()) ctx.scope.set(who); // the page then marks that agent's model as in use
    try {
      const res = await ctx.api.rest('/api/local-models/activate', { method: 'POST', profile: who, body: { model_id: item.variantId } });
      if (res?.job_id) env.jobs.track(res.job_id, { name, agent: who, kind: 'model-activate' });
    } catch (error) {
      if (!env.isAbort(error)) env.toastError(error, { managed: true });
    }
  }

  async function eject(item) {
    if (ctx.readOnly || !item.variantId) return;
    try {
      await ctx.api.rest('/api/local-models/eject', { method: 'POST', body: { model_id: item.variantId } });
      ctx.toast({ kind: 'success', title: t('ejectedToast', { name: item.name }) });
    } catch (error) {
      if (!env.isAbort(error)) env.toastError(error);
    }
    env.refreshSoon({ hardware: true });
  }

  async function remove(item) {
    if (ctx.readOnly || !item.variantId) return;
    const users = await env.agentsUsing(item.variantId);
    const bytes = model.stagedSize(env.data.status, item.variantId);
    const bullets = [t('deleteBulletUndo')];
    if (users.length) bullets.push(t('deleteBulletUsed', { agents: ctx.fmt.list ? ctx.fmt.list(users) : users.join(', ') }));
    if (item.res.state === 'loaded') bullets.push(t('deleteBulletLoaded'));
    // w4check: name the model as the rest of the page does ("Tern 4B (Q8_0)"), not by its file id.
    const quant = item.quant || item.row?.downloaded_quant || '';
    const label = item.name ? (quant ? `${item.name} (${quant})` : item.name) : item.variantId;
    const ok = await kit.confirm({
      title: t('deleteTitle', { name: label }),
      message: bytes ? t('deleteMessage', { size: env.size(bytes) }) : t('deleteMessageNoSize'),
      bullets,
      confirmLabel: t('deleteConfirm'),
      tone: 'destructive',
    });
    if (!ok) return;
    try {
      await ctx.api.rest(`/api/local-models/models/${encodeURIComponent(item.variantId)}`, { method: 'DELETE' });
      ctx.toast({ kind: 'success', title: t('deletedToast', { name: label }) });
      if (selected === item.key) env.insp.close();
    } catch (error) {
      if (!env.isAbort(error)) env.toastError(error);
    }
    env.refreshSoon({ catalog: true, hardware: true });
  }

  // ---------- rows ----------
  function currentItem(key) {
    return controllers.get(key)?.item || null;
  }

  function makeRow(item) {
    const metaEl = h('span', { class: 'hs-lm-meta' });
    const actionsEl = h('span', { class: 'hs-lm-actions' });
    const ctl = { item, metaSig: '', actSig: '', textSig: '', progress: null, handle: null };
    ctl.handle = kit.row({
      id: item.key,
      leading: leadNode(item),
      title: titleNode(item),
      subtitle: subtitleText(item),
      meta: metaEl,
      accessory: actionsEl,
      selected: selected === item.key,
      onOpen: item.type === 'download' ? null : () => select(item.key),
      menu: () => menuFor(ctl.item),
    });
    ctl.handle.el.dataset.model = item.row?.id || item.variantId || item.job?.modelId || '';
    ctl.handle.el.classList.add('hs-lm-row');
    ctl.metaEl = metaEl;
    ctl.actionsEl = actionsEl;
    ctl.textSig = `${item.name}|${subtitleText(item)}|${item.type === 'catalog' ? `${item.row.recommended}${item.row.vision}` : ''}`;
    update(ctl, item, true);
    return ctl;
  }

  function update(ctl, item, first = false) {
    ctl.item = item;
    const textSig = `${item.name}|${subtitleText(item)}|${item.type === 'catalog' ? `${item.row.recommended}${item.row.vision}` : ''}`;
    if (!first && textSig !== ctl.textSig) {
      ctl.textSig = textSig;
      ctl.handle.update({ title: titleNode(item), subtitle: subtitleText(item) });
    }
    const job = item.job;
    const showJob = job && (job.active || job.failed);
    const metaSig = showJob ? `job:${job.id}:${job.status}:${job.determinate}` : `fit:${item.fit.key}:${JSON.stringify(item.fit.params)}`;
    if (metaSig !== ctl.metaSig) {
      ctl.metaSig = metaSig;
      ctl.progress = showJob ? progressNode(job) : null;
      ctl.metaEl.replaceChildren(showJob ? ctl.progress.el : fitNode(item.fit));
      ctl.handle.el.classList.toggle('has-progress', Boolean(showJob));
    } else if (ctl.progress && showJob) ctl.progress.set(job);
    const actSig = actionSig(item);
    if (actSig !== ctl.actSig) {
      ctl.actSig = actSig;
      const focused = ctl.actionsEl.contains(globalThis.document?.activeElement);
      ctl.actionsEl.replaceChildren(...actionNodes(item).map((node) => node.el || node));
      if (focused) ctl.actionsEl.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    }
    ctl.handle.el.classList.toggle('is-in-use', Boolean(item.inUse));
  }

  function groupFor(title, rows, { footer = '', count = null } = {}) {
    return kit.insetGroup({ title, count, footer, rows: rows.map((ctl) => ctl.handle) }).el;
  }

  function render() {
    const items = computeItems();
    const sig = JSON.stringify([
      items.downloads.map((i) => i.key), items.catalog.map((i) => i.key), items.staged.map((i) => i.key),
      env.catalogState(), env.filtersActive(), Boolean(env.data.catalog), agent(), Boolean(env.data.status),
    ]);
    const live = new Set();
    const ensure = (item) => {
      live.add(item.key);
      const existing = controllers.get(item.key);
      if (existing) { update(existing, item); return existing; }
      const ctl = makeRow(item);
      controllers.set(item.key, ctl);
      return ctl;
    };
    const dl = items.downloads.map(ensure);
    const cat = items.catalog.map(ensure);
    const stg = items.staged.map(ensure);
    for (const key of [...controllers.keys()]) if (!live.has(key)) controllers.delete(key);
    if (sig !== structure) {
      structure = sig;
      // Downloads without a catalog row (Hugging Face builds).
      downloadsEl.replaceChildren(...(dl.length ? [groupFor(t('groupDownloads'), dl, { count: dl.length })] : []));
      // The catalog, or its read-only / error / loading state.
      const cs = env.catalogState();
      if (cs === 'readonly') {
        catalogEl.replaceChildren(h('div', { class: 'hs-lm-ro' },
          h('p', { class: 'hs-lm-caption', text: t('groupCatalog') }),
          kit.readOnlyState({ tier: 'B1', host: model.HOSTS.catalog, what: 'outbound' }),
          h('p', { class: 'hs-lm-footnote', text: t('catalogReadOnlyHint', { host: model.HOSTS.catalog }) })));
      } else if (cs === 'error') {
        catalogEl.replaceChildren(h('p', { class: 'hs-lm-caption', text: t('groupCatalog') }), kit.errorState({ error: env.data.catalogError, onRetry: () => env.reloadCatalog() }));
      } else if (cs === 'loading') {
        catalogEl.replaceChildren(h('p', { class: 'hs-lm-caption', text: t('groupCatalog') }), kit.skeleton({ kind: 'rows', count: 5 }));
      } else if (!cat.length && env.data.catalog?.length && env.filtersActive()) {
        catalogEl.replaceChildren(h('p', { class: 'hs-lm-caption', text: t('groupCatalog') }), kit.emptyState({ icon: 'search', title: t('noMatchTitle'), message: t('noMatchMessage'), actions: [{ label: t('clearFilters'), onClick: () => env.clearFilters() }] }));
      } else if (cat.length) {
        catalogEl.replaceChildren(groupFor(t('groupCatalog'), cat, { footer: t('groupCatalogFooter'), count: cat.length }));
      } else catalogEl.replaceChildren();
      // Staged models no catalog row claims (all of them when there is no catalog).
      const onlyGroup = cs === 'readonly' || cs === 'error';
      if (stg.length) stagedEl.replaceChildren(groupFor(onlyGroup ? t('groupStagedOnly') : t('groupStaged'), stg, { footer: t('groupStagedFooter'), count: stg.length }));
      else if (onlyGroup && env.data.status && !env.filtersActive()) {
        stagedEl.replaceChildren(h('p', { class: 'hs-lm-caption', text: t('groupStagedOnly') }), kit.emptyState({ icon: 'local-models', title: t('stagedEmptyTitle'), message: t('stagedEmptyMessage') }));
      } else stagedEl.replaceChildren();
    }
    for (const ctl of controllers.values()) ctl.handle.setSelected(ctl.item.key === selected);
    syncInspector();
    return items;
  }

  // ---------- inspector ----------
  function select(key) {
    const ctl = controllers.get(key);
    if (!ctl) return false;
    selected = key;
    for (const other of controllers.values()) other.handle.setSelected(other.item.key === key);
    inspSig = '';
    syncInspector(true);
    return true;
  }

  function kv(title, value) {
    return kit.row({ kv: true, title, meta: value === null || value === undefined || value === '' ? '—' : String(value) });
  }

  function inspectorNode(item) {
    const st = env.data.status;
    const row = item.row || null;
    const head = h('div', { class: 'hs-lm-insp-head' },
      kit.monogram(monoName(item.name), { id: item.variantId || item.key, size: 40 }),
      h('div', { class: 'hs-lm-insp-titles' },
        h('div', { class: 'hs-lm-insp-badges' }, fitNode(item.fit),
          row?.recommended ? kit.badge({ text: t('recommended'), tone: 'accent', title: t(model.recommendedKey(row.recommended_reason)) }) : null,
          item.inUse ? kit.badge({ text: t('usedBy', { agent: agent() }), tone: 'accent' }) : null),
        row?.description ? h('p', { class: 'hs-lm-insp-desc', text: row.description }) : null));
    const parts = [head];
    if (item.job && (item.job.active || item.job.failed)) {
      const p = progressNode(item.job, { compact: false });
      parts.push(h('div', { class: 'hs-lm-insp-progress' }, p.el));
    }
    const actions = actionNodes(item).filter((node) => !(node.el || node).classList?.contains('hs-lm-more'));
    const extra = [];
    if (item.type !== 'download' && (item.type === 'staged' || row?.downloaded)) {
      const del = kit.button({ size: 'regular', kind: 'destructive', label: t('menuDelete'), icon: 'trash', onClick: () => remove(currentItem(item.key) || item) });
      if (ctx.readOnly) kit.disableForReadOnly(del);
      else if (item.job && item.job.active) del.setDisabled(true, t('phaseDownloading'));
      extra.push(del);
    }
    if (actions.length || extra.length) parts.push(h('div', { class: 'hs-lm-insp-actions' }, ...actions.map((n) => n.el || n), ...extra.map((n) => n.el)));
    const details = [];
    if (row) {
      const quant = row.downloaded ? (row.downloaded_quant || row.quant) : row.quant;
      if (quant) details.push(kv(t('inspBuild'), row.quant_validated && !row.downloaded ? t('inspBuildChecked', { quant }) : quant));
      if (row.downloaded) details.push(kv(t('inspSizeOnMac'), env.size(model.stagedSize(st, row.downloaded_model_id)) || row.size_label));
      else details.push(kv(t('inspSize'), row.size_label));
      const grows = row.start_window && row.native_context && row.start_window < row.native_context;
      details.push(kv(t('inspContext'), grows ? t('inspContextGrows', { start: row.start_window_label, full: row.native_context_label }) : row.native_context_label));
      details.push(kv(t('inspImages'), row.vision ? t('inspYes') : t('inspNo')));
      details.push(kv(t('inspDrafting'), row.mtp ? t('inspYes') : t('inspNo')));
      if (row.min_engine) details.push(kv(t('inspEngine'), `llama.cpp ${row.min_engine}`));
      if (row.downloaded_model_id) details.push(kv(t('inspId'), row.downloaded_model_id));
    } else if (item.staged) {
      if (item.quant) details.push(kv(t('inspBuild'), item.quant));
      details.push(kv(t('inspSizeOnMac'), env.size(item.staged.size_bytes) || item.staged.size_label));
      details.push(kv(t('inspId'), item.variantId));
    }
    if (item.res?.state === 'loaded' && item.res.window) details.push(kv(t('inspStatus'), t('inspLoadedWindow', { window: item.res.window })));
    if (item.variantId) details.push(kv(t('inspUsedBy'), item.inUse ? agent() : t('inspNobody')));
    parts.push(kit.insetGroup({ rows: details }).el);
    const notes = [];
    if (row?.fit_summary || row?.fit_detail) notes.push(kit.row({ title: t('inspFit'), subtitle: [row.fit_summary, row.fit_detail].filter(Boolean).join(' — ') }));
    if (row?.quant_reason) notes.push(kit.row({ title: t('inspWhy'), subtitle: row.quant_reason }));
    if (row?.recommended) notes.push(kit.row({ title: t('inspRecommended'), subtitle: t(model.recommendedKey(row.recommended_reason)) }));
    if (notes.length) parts.push(h('div', { class: 'hs-lm-wrap' }, kit.insetGroup({ rows: notes }).el));
    return h('div', { class: 'hs-lm-insp' }, ...parts);
  }

  function syncInspector(force = false) {
    if (!selected) return;
    const ctl = controllers.get(selected);
    if (!ctl) {
      // Gone from the list (deleted, filtered out): keep it open only while a matching item still exists.
      const all = [...lastItems.catalog, ...lastItems.staged];
      if (!all.some((item) => item.key === selected)) { env.insp.close(); selected = null; }
      return;
    }
    const item = ctl.item;
    const job = item.job;
    const sig = JSON.stringify([item.key, item.fit, item.inUse, item.res, job ? [job.id, job.status, job.canPause, job.canResume] : null, agent(), ctx.readOnly, env.engineInstalled()]);
    if (!force && sig === inspSig && env.insp.isOpen()) {
      const bar = env.insp.body?.querySelector?.('.hs-lm-insp-progress');
      if (bar && job) { const p = progressNode(job, { compact: false }); bar.replaceChildren(p.el); }
      return;
    }
    inspSig = sig;
    const scroll = env.insp.body?.scrollTop || 0;
    env.insp.open(inspectorNode(item), { title: item.name });
    if (!force && env.insp.body) env.insp.body.scrollTop = scroll;
  }

  /** Bring a row into view (the Activity chip, a deep link). */
  function reveal(key) {
    const ctl = controllers.get(key);
    if (!ctl) return false;
    ctl.handle.el.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    ctl.handle.el.classList.remove('is-flash');
    void ctl.handle.el.offsetWidth;
    ctl.handle.el.classList.add('is-flash');
    return true;
  }

  /** Find a row key from a deep-link id (catalog family id, variant id or staged id). */
  function keyFor(id) {
    const wanted = String(id || '').toLowerCase();
    if (!wanted) return null;
    for (const ctl of controllers.values()) {
      if (ctl.item.ids.some((x) => x && String(x).toLowerCase() === wanted)) return ctl.item.key;
    }
    return null;
  }

  return {
    downloadsEl,
    catalogEl,
    stagedEl,
    render,
    select,
    reveal,
    keyFor,
    download,
    onInspectorClosed() { selected = null; inspSig = ''; for (const ctl of controllers.values()) ctl.handle.setSelected(false); },
    get selected() { return selected; },
    items: () => lastItems,
    reset() { structure = ''; controllers.clear(); selected = null; inspSig = ''; },
  };
}
