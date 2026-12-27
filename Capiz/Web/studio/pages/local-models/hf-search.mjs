// Capiz › Local models › Find on Hugging Face (DESIGN §6.16, research §4.2): opt-in and outbound. Nothing is
// sent until the user starts a search and agrees that it contacts huggingface.co (remembered per page when asked).
// GET /api/local-models/search?q=&limit=20 (2+ characters, 350 ms debounce) lists repos; a repo opens a sheet with
// its builds (GET /search/files?repo=, fit per build); Download → POST /download-browsed {repo, paths}. Both GETs are
// on BUILD-PLAN §8.3's "never" list, so the read-only test shows a read-only state here and never calls them.

const CONSENT_KEY = 'hubConsent';

export function createHub(env) {
  const { ctx, kit, t, model } = env;
  const h = kit.h;
  const state = { opened: false, query: '', hits: [], loading: false, error: null, searched: '', seq: 0, timer: 0, consent: null };
  const el = h('section', { class: 'hs-lm-section hs-lm-hub', dataset: { section: 'hub' }, id: 'hsLocalModelsHub' });
  const caption = h('p', { class: 'hs-lm-caption', text: t('hubTitle') });
  const box = h('div', { class: 'hs-lm-hub-box' });
  const results = h('div', { class: 'hs-lm-hub-results', aria: { live: 'polite' } });
  el.append(caption, box, results);
  let search = null;

  function readOnlyBlocked() {
    return !model.tierAllows(ctx.readOnly, ctx.readOnlyTier, 'never');
  }

  function render() {
    if (readOnlyBlocked()) {
      env.skip('hub');
      box.replaceChildren(kit.readOnlyState({ tier: null, host: model.HOSTS.models, what: 'outbound' }));
      results.replaceChildren();
      return;
    }
    if (!state.opened) {
      box.replaceChildren(h('div', { class: 'hs-lm-hub-intro' },
        h('span', { class: 'hs-lm-hub-glyph', attrs: { 'aria-hidden': 'true' } }, kit.icon('globe', { size: 18 })),
        h('div', { class: 'hs-lm-hub-text' }, h('p', { text: t('hubIntro') }), h('p', { class: 'hs-lm-footnote', text: t('hubContacts') })),
        kit.button({ label: t('hubStart'), icon: 'search', kind: 'secondary', onClick: () => { void open(); } }).el));
      results.replaceChildren();
      return;
    }
    if (!search) {
      search = kit.searchField({
        placeholder: t('hubPlaceholder'),
        ariaLabel: t('hubPlaceholder'),
        debounceMs: model.HUB_DEBOUNCE_MS,
        onInput: (text) => { state.query = text; void run(); },
        onSubmit: (text) => { state.query = text; void run(true); },
      });
    }
    box.replaceChildren(h('div', { class: 'hs-lm-hub-bar' }, search.el, h('span', { class: 'hs-lm-footnote', text: t('hubContacts') })));
    renderResults();
  }

  function renderResults() {
    if (!state.opened) { results.replaceChildren(); return; }
    if (!model.hubQueryOk(state.query)) {
      results.replaceChildren(h('p', { class: 'hs-lm-footnote hs-lm-hub-hint', text: t('hubHint') }));
      return;
    }
    if (state.error) {
      const message = env.message(state.error.fullMessage ?? state.error.message ?? '');
      results.replaceChildren(kit.infoCallout({ tone: 'warn', title: t('hubDown'), text: message, action: { label: ctx.common('retry'), icon: 'refresh', onClick: () => { void run(true); } } }));
      return;
    }
    if (state.loading && !state.hits.length) {
      results.replaceChildren(h('div', { class: 'hs-lm-hub-wait' }, kit.spinner({ size: 14 }), h('span', { text: t('hubSearching') })));
      return;
    }
    if (!state.hits.length) {
      results.replaceChildren(kit.emptyState({ icon: 'search', title: t('hubNoHits', { query: state.searched || state.query.trim() }) }));
      return;
    }
    const rows = state.hits.map((hit) => {
      const repo = model.splitRepo(hit.repo);
      const when = hit.updated ? ctx.fmt.relTime(hit.updated) : '';
      const meta = when
        ? t('hubHitMeta', { downloads: ctx.fmt.compact(hit.downloads), likes: ctx.fmt.compact(hit.likes), when })
        : t('hubHitMetaNoDate', { downloads: ctx.fmt.compact(hit.downloads), likes: ctx.fmt.compact(hit.likes) });
      return kit.row({
        id: hit.repo,
        leading: kit.monogram(String(repo.name).split(/[\s_-]+/)[0] || repo.name, { id: hit.repo, size: 24 }),
        title: h('span', { class: 'hs-lm-row-title' }, h('span', { class: 'hs-lm-row-name', text: repo.name }), hit.gated ? kit.badge({ text: t('hubGated'), tone: 'warn', title: t('hubGatedHint') }) : null),
        subtitle: `${repo.org} · ${meta}`,
        accessory: 'chevron',
        onOpen: () => { void openRepo(hit); },
        ariaLabel: `${hit.repo}${hit.gated ? `, ${t('hubGated')}` : ''}`,
      });
    });
    results.replaceChildren(kit.insetGroup({ title: t('hubResults'), rows, count: state.hits.length }).el);
    results.classList.toggle('is-dimmed', state.loading);
  }

  /** The opt-in: a one-time disclosure that searching contacts huggingface.co ("Don't ask again" is remembered). */
  async function open() {
    if (readOnlyBlocked()) return;
    if (state.consent === null) state.consent = Boolean(await ctx.store.get(CONSENT_KEY, false).catch(() => false));
    if (!state.consent) {
      const remember = kit.checkbox({ label: t('hubConsentRemember') });
      const sheet = kit.sheet({
        title: t('hubConsentTitle'),
        size: 'small',
        body: [
          h('p', { class: 'hs-lm-sheet-text', text: t('hubConsentText') }),
          remember.el,
        ],
        actions: [{ id: 'cancel', label: ctx.common('cancel'), kind: 'cancel' }, { id: 'go', label: t('hubConsentGo'), kind: 'primary' }],
      });
      const choice = await sheet.result;
      if (choice !== 'go') return;
      if (remember.checked) { state.consent = true; await ctx.store.set(CONSENT_KEY, true).catch(() => {}); }
    }
    state.opened = true;
    render();
    setTimeout(() => search?.focus(), 40);
  }

  async function run(now = false) {
    clearTimeout(state.timer);
    const query = String(state.query || '').trim();
    if (!model.hubQueryOk(query)) { state.hits = []; state.error = null; state.loading = false; renderResults(); return; }
    const seq = ++state.seq;
    state.loading = true;
    state.error = null;
    renderResults();
    void now;
    try {
      const payload = await env.read('/api/local-models/search', { query: { q: query, limit: 20 }, timeoutMs: 30_000 });
      if (seq !== state.seq) return;
      state.hits = model.normaliseHits(payload);
      state.searched = query;
    } catch (error) {
      if (seq !== state.seq || env.isAbort(error)) return;
      state.error = error;
      state.hits = [];
    }
    state.loading = false;
    renderResults();
  }

  // ---------- repo sheet ----------
  async function openRepo(hit) {
    const repo = model.splitRepo(hit.repo);
    const list = h('div', { class: 'hs-lm-hub-files' }, h('div', { class: 'hs-lm-hub-wait' }, kit.spinner({ size: 14 }), h('span', { text: t('hubRepoLoading') })));
    const footer = h('p', { class: 'hs-lm-footnote', text: t('hubRepoFooter') });
    const body = [hit.gated ? kit.infoCallout({ tone: 'warn', title: t('hubGated'), text: t('hubGatedHint') }) : null, list, footer].filter(Boolean);
    const sheet = kit.sheet({
      title: t('hubRepoTitle', { name: repo.name }),
      subtitle: t('hubRepoSubtitle', { org: repo.org || hit.repo }),
      size: 'medium',
      body,
      actions: [{ id: 'close', label: t('hubClose'), kind: 'cancel', isDefault: true }],
    });
    try {
      const payload = await env.read('/api/local-models/search/files', { query: { repo: hit.repo }, timeoutMs: 30_000 });
      const files = model.normaliseFiles(payload);
      if (!files.length) {
        list.replaceChildren(kit.emptyState({ icon: 'file', title: t('hubRepoEmpty') }));
        return;
      }
      const rows = files.map((file) => {
        const fit = model.hubFit(file.fit);
        const btn = kit.button({ size: 'small', kind: 'secondary', icon: 'download', label: t('hubDownload'), onClick: async () => {
          btn.setBusy(true);
          const okay = await downloadBuild(hit, file);
          btn.setBusy(false);
          if (okay) sheet.close('done');
        } });
        if (ctx.readOnly) kit.disableForReadOnly(btn);
        return kit.row({
          id: file.label,
          leading: h('span', { class: 'hs-k-row-glyph' }, kit.icon('file', { size: 15 })),
          title: file.label,
          subtitle: [file.total ? env.size(file.total) : '', file.paths.length > 1 ? t('hubParts', { count: file.paths.length }) : ''].filter(Boolean).join(' · '),
          meta: kit.statusDot({ tone: fit.tone, label: t(fit.key) }),
          accessory: btn,
        });
      });
      list.replaceChildren(kit.insetGroup({ title: t('hubBuilds'), rows, count: files.length }).el);
    } catch (error) {
      if (env.isAbort(error)) return;
      list.replaceChildren(kit.errorState({ error, onRetry: () => { sheet.close(null); void openRepo(hit); } }));
    }
  }

  async function downloadBuild(hit, file) {
    if (ctx.readOnly) return false;
    try {
      const res = await ctx.api.rest('/api/local-models/download-browsed', { method: 'POST', body: { repo: hit.repo, paths: file.paths } });
      const name = res?.model_id || file.label;
      if (res?.already_downloaded) ctx.toast({ kind: 'info', title: t('alreadyDownloadedToast', { name }) });
      else if (res?.job_id) {
        env.jobs.track(res.job_id, { name, kind: 'model-download' });
        ctx.toast({ kind: 'info', title: t('downloadStartedToast', { name }), detail: env.contacts('models') });
      }
      env.refreshSoon({});
      return true;
    } catch (error) {
      if (!env.isAbort(error)) env.toastError(error);
      return false;
    }
  }

  return {
    el,
    render,
    open,
    stop() { clearTimeout(state.timer); state.seq += 1; },
    debug() { return { opened: state.opened, query: state.query, hits: state.hits.length, error: state.error ? state.error.kind || 'error' : null, loading: state.loading, blocked: readOnlyBlocked() }; },
  };
}
