// Capiz: dev page that mounts any tab module alone (BUILD-PLAN §4.4), so a tab built by one unit can be
// tested before its parent page exists: __hsStudio.go('_host', { params: { module: 'connections/mcp/mcp.mjs' } }).
// The module path is relative to Web/studio/pages/ and must stay inside it.

export const page = Object.freeze({ id: '_host', title: 'Tab host', icon: 'puzzle', scope: 'profile', tabs: [] });

const MODULE_PATH = /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\.mjs$/;

export async function mount(root, ctx) {
  const { kit, common: c } = ctx;
  const frame = kit.pageFrame({ page: '_host', title: c('hostTitle'), icon: 'puzzle', scope: ctx.scope, layout: 'l1' });
  root.append(frame.root);
  let current = { module: '', handle: null, pane: null, error: null };
  let resolveReady;
  let readyPromise = new Promise((resolve) => { resolveReady = resolve; });

  function reset() {
    try { current.handle?.unmount?.(); } catch (error) { console.warn('Capiz _host: unmount failed', error); }
    current.pane?.remove();
    current = { module: '', handle: null, pane: null, error: null };
    frame.body.replaceChildren();
    frame.setTabs(null);
  }

  async function load(modulePath, params) {
    const path = String(modulePath || '').trim();
    if (path === current.module && current.handle) {
      await current.handle.show?.({ params, reason: 'params' });
      return;
    }
    reset();
    current.module = path;
    if (!path) {
      frame.setSubtitle('');
      frame.body.append(kit.emptyState({ icon: 'puzzle', title: c('hostTitle'), message: c('hostMissing') }));
      return;
    }
    if (!MODULE_PATH.test(path) || path.split('/').includes('..')) {
      current.error = 'invalid_module';
      frame.body.append(kit.emptyState({ icon: 'slash-circle', title: c('hostTitle'), message: c('hostInvalid') }));
      return;
    }
    frame.setSubtitle(path);
    const pane = kit.h('div', { class: 'hs-k-tabpane', role: 'tabpanel' });
    frame.body.append(pane);
    current.pane = pane;
    try {
      const moduleUrl = new URL(`../${path}`, import.meta.url).href;
      const mod = await import(moduleUrl);
      const mountTab = mod?.mountTab || mod?.mount;
      if (typeof mountTab !== 'function') throw new Error('No mountTab export');
      if (mod.tab?.title) frame.setTitle(mod.tab.title);
      // Like a parent page (kit.tabHost): the module's tab.css first, then a context whose prototype is the page ctx,
      // so `signal` and `readOnly` stay live (a spread froze them; P-memgraph hook 5).
      const sheets = [].concat(mod?.tab?.css || []).map((file) => new URL(file, moduleUrl).href);
      await Promise.all(sheets.map((href) => kit.loadTabStylesheet(href)));
      current.handle = await mountTab(pane, Object.create(ctx, { frame: { value: frame, enumerable: true } }));
      await current.handle?.show?.({ params, reason: 'open' });
      if (current.handle?.ready) await current.handle.ready;
    } catch (error) {
      console.warn(`Capiz _host: ${path} could not load`, error);
      current.error = 'not_built';
      pane.replaceChildren(kit.emptyState({ icon: 'puzzle', title: c('tabNotBuiltTitle'), message: c('tabNotBuiltMessage') }));
    }
  }

  return {
    async show({ params = {} } = {}) {
      readyPromise = new Promise((resolve) => { resolveReady = resolve; });
      const { module: modulePath, ...rest } = params || {};
      try { await load(modulePath ?? current.module, rest); } finally { resolveReady(); }
    },
    hide() { try { current.handle?.hide?.(); } catch { /* ignore */ } },
    async refresh(opts) { await current.handle?.refresh?.(opts); },
    get ready() { return readyPromise; },
    debugState() {
      let inner = {};
      try { inner = current.handle?.debugState?.() || {}; } catch (error) { inner = { errors: [String(error?.message || error)] }; }
      return { profile: ctx.scope.get(), tab: null, loaded: Boolean(current.handle), counts: {}, selected: null, errors: current.error ? [current.error] : [], readOnlySkipped: [], module: current.module, inner };
    },
    unmount() { reset(); frame.dispose(); root.replaceChildren(); },
  };
}
