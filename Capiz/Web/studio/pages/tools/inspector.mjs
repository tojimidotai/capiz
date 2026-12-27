// Capiz › Tools › inspector (DESIGN §6.4; skills-tools §4.2-4.3). One toolset: its switch, the tools it adds,
// and its setup, loaded only when opened (GET …/{name}/config can reach the Nous portal, so it is never read for the
// list): the providers (PUT …/provider, per capability for web), the focused provider's keys (PUT …/env, declared keys
// only, secret fields that never show a saved value), a one-time install (POST …/post-setup → tasks.mjs), and the
// image/video model (GET …/models + PUT …/model). Read-only test: only `file`'s config is a Tier A read; the others show
// the read-only state naming the portal.

export function createInspector(env) {
  const { ctx, kit, t, model, insp } = env;
  const h = kit.h;
  let current = null; // per open toolset: { name, profile, gen, sw, setupEl, badges, byline, config, focus, error, loading }
  let seq = 0;
  const errors = [];

  // ---------- head ----------
  function badgesFor(row) {
    const list = [kit.badge({ text: row.enabled ? t('badgeOn') : t('badgeOff'), tone: row.enabled ? 'ok' : 'neutral' })];
    const st = model.rowState(row);
    if (st === 'needs-setup' || st === 'off-needs-setup') list.push(kit.badge({ text: t('badgeNeedsSetup'), tone: st === 'needs-setup' ? 'warn' : 'neutral' }));
    if (row.plugin) list.push(kit.badge({ text: t('badgePlugin') }));
    return list;
  }

  function bylineText(row) {
    const kind = row.plugin ? t('inspPlugin') : t('inspBuiltin');
    return row.tools.length ? t('inspByline', { kind, tools: t('toolsCount', { count: row.tools.length }) }) : kind;
  }

  function build(row, gen) {
    const agent = env.profile();
    const sw = kit.toggle({ checked: row.enabled, label: t('inspSwitch', { agent }), onChange: (next) => env.setEnabled(row.name, next) });
    kit.disableForReadOnly(sw);
    const tile = h('span', { class: 'hs-tools-insp-tile', attrs: { 'aria-hidden': 'true' } }, kit.icon(model.glyphFor(row.name), { size: 20 }));
    const byline = h('p', { class: 'hs-tools-insp-byline', text: bylineText(row) });
    const badges = h('div', { class: 'hs-tools-badges' }, ...badgesFor(row));
    const head = h('div', { class: 'hs-tools-insp-head' }, tile, h('div', { class: 'hs-tools-insp-titles' }, byline, badges));
    const description = model.describesMoreThanTools(row) ? h('p', { class: 'hs-tools-insp-desc', text: row.description }) : null;
    const switches = kit.insetGroup({ rows: [kit.row({ leading: 'check', title: t('inspSwitch', { agent }), subtitle: t('inspSwitchHelp'), accessory: sw })] });
    switches.el.classList.add('hs-tools-wrap');
    const toolsBody = row.tools.length
      ? h('div', { class: 'hs-tools-chips' }, ...row.tools.map((name) => h('code', { class: 'hs-tools-chip', text: name })))
      : h('p', { class: 'hs-tools-note', text: t('inspNoTools') });
    const toolsSection = h('section', { class: 'hs-tools-section', aria: { label: t('inspToolsTitle') } },
      h('h3', { class: 'hs-tools-section-title', text: t('inspToolsTitle') }), toolsBody);
    const setupEl = h('div', { class: 'hs-tools-setup' });
    const setupSection = h('section', { class: 'hs-tools-section', aria: { label: t('inspSetupTitle') } },
      h('h3', { class: 'hs-tools-section-title', text: t('inspSetupTitle') }), setupEl);
    const node = h('div', { class: 'hs-tools-insp' }, head, description, switches.el, toolsSection, setupSection);
    const state = { name: row.name, profile: agent, gen, sw, setupEl, badges, byline, config: null, focus: '', error: null, loading: false, models: null, modelsError: null, keyFields: null };
    return { node, state };
  }

  // ---------- config ----------
  async function loadConfig(state, { force = false } = {}) {
    if (!current || current !== state) return;
    const need = model.configNeed(state.name);
    if (!env.allows(need)) {
      env.skip(`config:${state.name}`);
      state.config = null;
      renderSetup(state);
      return;
    }
    if (state.config && !force) { renderSetup(state); return; }
    state.loading = true;
    if (!state.config) renderSetup(state);
    try {
      const payload = await env.read(`/api/tools/toolsets/${encodeURIComponent(state.name)}/config`, { profile: state.profile });
      if (current !== state) return;
      state.config = model.normaliseConfig(payload);
      state.error = null;
      const focus = model.focusProvider(state.config, state.focus);
      state.focus = focus?.name || '';
    } catch (error) {
      if (current !== state) return;
      if (env.isAbort(error)) { state.loading = false; return; }
      state.error = error;
    }
    state.loading = false;
    renderSetup(state);
  }

  function renderSetup(state) {
    const row = env.row(state.name);
    const el = state.setupEl;
    if (!env.allows(model.configNeed(state.name))) {
      el.replaceChildren(kit.readOnlyState({ tier: 'B2', host: model.CONFIG_HOST, what: 'outbound' }));
      return;
    }
    if (!state.config) {
      if (state.error) el.replaceChildren(kit.errorState({ error: state.error, onRetry: () => { state.error = null; void loadConfig(state, { force: true }); } }));
      else el.replaceChildren(kit.skeleton({ kind: 'rows', count: 3 }));
      return;
    }
    const config = state.config;
    if (!config.hasCategory) {
      el.replaceChildren(noCategory(row));
      return;
    }
    const parts = [providerGroup(state)];
    const focus = model.focusProvider(config, state.focus);
    if (focus) parts.push(providerDetail(state, focus));
    if (state.error) parts.unshift(kit.infoCallout({ tone: 'warn', title: kit.errorTitle(state.error), text: messageOf(state.error) }));
    el.replaceChildren(...parts);
  }

  function messageOf(error) {
    return String(error?.fullMessage ?? error?.message ?? '').trim();
  }

  function noCategory(row) {
    if (!row || row.configured) return kit.infoCallout({ tone: 'neutral', icon: 'check', title: t('configNothing'), text: t('configNothingText') });
    const agent = env.profile();
    if (row.name === 'vision') {
      return kit.infoCallout({ tone: 'warn', title: t('configNotSet'), text: t('configVisionText', { agent }), action: { label: t('openAgents'), onClick: () => { void ctx.router.go('agents'); } } });
    }
    if (row.plugin) {
      // Opens the plugin's own row in Hermes Market › Installed (w2check gap: it opened the list only).
      return kit.infoCallout({ tone: 'warn', title: t('configNotSet'), text: t('configPluginText'), action: { label: t('openMarket'), onClick: () => { void ctx.router.go('market', { tab: 'installed', params: { select: row.name } }); } } });
    }
    return kit.infoCallout({ tone: 'warn', title: t('configNotSet'), text: t('configGenericText') });
  }

  // ---------- providers ----------
  function statusBadge(provider) {
    switch (provider.status) {
      case 'needs_keys': return kit.badge({ text: t('providerNeedsKey'), tone: 'warn' });
      case 'needs_auth': return kit.badge({ text: t('providerNeedsSignIn'), tone: 'warn' });
      case 'needs_setup': return kit.badge({ text: t('providerNeedsInstall'), tone: 'neutral' });
      default: return kit.badge({ text: t('providerReady'), tone: 'ok' });
    }
  }

  function statusWord(provider) {
    return { needs_keys: t('providerNeedsKey'), needs_auth: t('providerNeedsSignIn'), needs_setup: t('providerNeedsInstall') }[provider.status] || t('providerReady');
  }

  function radio(on) {
    return h('span', { class: ['hs-tools-radio', on ? 'is-on' : null], attrs: { 'aria-hidden': 'true' } });
  }

  function providerMenu(state, provider) {
    const items = [{ id: 'focus', title: t('menuShowProvider'), onSelect: () => focusOn(state, provider.name) }];
    const can = !ctx.readOnly && !state.busy;
    if (state.name === 'web' && provider.webBackend) {
      items.push({ separator: true });
      items.push({ id: 'both', title: t('menuUseForBoth'), enabled: can, onSelect: () => { void useProvider(state, provider, null); } });
      if (provider.capabilities.includes('search')) items.push({ id: 'search', title: t('menuUseForSearch'), enabled: can, onSelect: () => { void useProvider(state, provider, 'search'); } });
      if (provider.capabilities.includes('extract')) items.push({ id: 'extract', title: t('menuUseForReading'), enabled: can, onSelect: () => { void useProvider(state, provider, 'extract'); } });
    } else if (!provider.active) {
      items.push({ separator: true }, { id: 'use', title: t('useProvider', { name: provider.name }), enabled: can, onSelect: () => { void useProvider(state, provider, null); } });
    }
    return items;
  }

  function providerGroup(state) {
    const config = state.config;
    const rows = config.providers.map((provider) => {
      const aria = provider.active ? t('providerRowInUse', { name: provider.name, status: statusWord(provider) }) : t('providerRowLabel', { name: provider.name, status: statusWord(provider) });
      const handle = kit.row({
        id: provider.name,
        leading: radio(provider.active),
        title: provider.name,
        subtitle: [provider.badge, provider.tag].filter(Boolean).join(' · '),
        accessory: statusBadge(provider),
        selected: provider.name === state.focus,
        onOpen: () => focusOn(state, provider.name),
        menu: () => providerMenu(state, provider),
        ariaLabel: aria,
      });
      handle.el.classList.add('hs-tools-provider');
      handle.el.title = [provider.name, provider.badge, provider.tag].filter(Boolean).join(' · ');
      handle.el.classList.toggle('is-active', provider.active);
      return handle;
    });
    let footer = t('providerFooter');
    if (config.web) {
      const label = (id, nous) => {
        if (!id) return t('webNone');
        const name = model.backendLabel(config, id);
        return nous ? t('viaNous', { name }) : name;
      };
      footer = t('webSummary', { search: label(config.web.search, config.web.searchViaNous), extract: label(config.web.extract, config.web.extractViaNous) });
    }
    const group = kit.insetGroup({ title: t('providerGroup'), count: config.providers.length, rows, footer });
    group.el.classList.add('hs-tools-providers');
    return group.el;
  }

  function focusOn(state, name) {
    if (current !== state || !state.config) return;
    state.focus = name;
    state.models = null;
    state.modelsError = null;
    renderSetup(state);
  }

  async function useProvider(state, provider, capability) {
    if (ctx.readOnly || state.busy) return;
    const toolset = env.row(state.name)?.label || state.name;
    state.busy = true;
    state.useButton?.setBusy(true);
    try {
      const body = { provider: provider.name };
      if (capability) body.capability = capability;
      const res = await ctx.api.rest(`/api/tools/toolsets/${encodeURIComponent(state.name)}/provider`, { method: 'PUT', profile: state.profile, body });
      if (res?.needs_nous_auth) {
        ctx.toast({ kind: 'warning', title: t('needsNousTitle', { provider: provider.name }), detail: t('needsNousDetail', { agent: state.profile }) });
      } else {
        const what = capability === 'search' ? t('whatSearch') : capability === 'extract' ? t('whatReading') : '';
        ctx.toast({ kind: 'success', title: what ? t('providerSetFor', { toolset, provider: provider.name, what }) : t('providerSet', { toolset, provider: provider.name }) });
      }
      state.focus = provider.name;
      state.models = null;
      env.afterWrite({ delay: 0 });
      await loadConfig(state, { force: true });
    } catch (error) {
      if (!env.isAbort(error)) ctx.toast({ kind: 'error', title: t('providerFailed', { provider: provider.name }), detail: messageOf(error) || kit.errorTitle(error) });
    } finally {
      state.busy = false;
      state.useButton?.setBusy(false);
    }
  }

  function statusSentence(provider, agent) {
    if (provider.status === 'needs_keys') return t('pStatusNeedsKeys');
    if (provider.status === 'needs_setup') return t('pStatusNeedsSetup');
    if (provider.status === 'needs_auth') {
      if (provider.authDetail === 'signed_out') return t('pStatusSignedOut', { agent });
      if (provider.authDetail === 'not_entitled') return t('pStatusNotEntitled', { agent });
      return t('pStatusNeedsAuth');
    }
    return t('pStatusReady');
  }

  function providerDetail(state, provider) {
    const agent = state.profile;
    const config = state.config;
    const allowed = model.allowedKeys(config);
    state.keyFields = null;
    const titleRow = h('div', { class: 'hs-tools-pd-head' },
      h('div', { class: 'hs-tools-pd-titles' },
        h('strong', { class: 'hs-tools-pd-name', text: provider.name }),
        h('p', { class: 'hs-tools-pd-status', text: statusSentence(provider, agent) })));
    let useButton = null;
    if (provider.active) {
      titleRow.append(kit.badge({ text: t('usingProvider', { agent }), tone: 'accent' }));
      state.useButton = null;
    } else {
      useButton = kit.button({ label: t('useProvider', { name: provider.name }), kind: 'primary', size: 'small', onClick: () => { void useProvider(state, provider, null); } });
      kit.disableForReadOnly(useButton);
      state.useButton = useButton;
      titleRow.append(useButton.el);
    }
    const parts = [titleRow];
    if (provider.status === 'needs_auth' && provider.managed) {
      parts.push(kit.infoCallout({ tone: 'neutral', icon: 'person', title: t('nousTitle'), text: provider.authDetail === 'not_entitled' ? t('nousNotEntitledText') : t('nousSignInText', { agent }) }));
    } else if (provider.status === 'needs_auth' && provider.postSetup) {
      // A sign-in post-setup (Hermes runs `tools post-setup <key>`, which opens the provider's sign-in page).
      const signIn = kit.button({ label: t('signInButton'), icon: 'person', size: 'small', onClick: () => env.tasks.startPostSetup({ key: provider.postSetup, toolset: state.name, label: provider.name, profile: agent }) });
      kit.disableForReadOnly(signIn);
      if (env.tasks.running('post-setup')) signIn.setDisabled(true, t('installBusy'));
      parts.push(h('div', { class: 'hs-tools-pd-install' }, h('p', { class: 'hs-tools-note', text: t('signInText', { provider: provider.name, agent }) }), signIn.el));
    } else if (provider.status === 'needs_auth') {
      parts.push(kit.infoCallout({ tone: 'neutral', icon: 'person', title: t('signInTitle'), text: t('signInGenericText', { agent }) }));
    }
    if (provider.postSetup && provider.status === 'needs_setup') {
      const install = kit.button({ label: t('installButton'), icon: 'download', size: 'small', onClick: () => env.tasks.startPostSetup({ key: provider.postSetup, toolset: state.name, label: provider.name, profile: agent }) });
      kit.disableForReadOnly(install);
      if (env.tasks.running('post-setup')) install.setDisabled(true, t('installBusy'));
      parts.push(h('div', { class: 'hs-tools-pd-install' }, h('p', { class: 'hs-tools-note', text: t('installHelp', { provider: provider.name }) }), install.el));
    }
    const keyEntries = [...provider.env.map((entry) => ({ ...entry, alt: false })), ...provider.altEnv.filter((entry) => allowed.has(entry.key) && !provider.env.some((e) => e.key === entry.key)).map((entry) => ({ ...entry, alt: true }))];
    const altOnly = provider.altEnv.filter((entry) => !allowed.has(entry.key));
    if (keyEntries.length) parts.push(keysForm(state, provider, keyEntries, allowed));
    if (altOnly.length) parts.push(h('p', { class: 'hs-tools-note', text: t('altKeyElsewhere', { keys: altOnly.map((entry) => entry.key).join(', ') }) }));
    if (model.MODEL_TOOLSETS.includes(state.name)) parts.push(modelsSection(state, provider));
    const detail = h('div', { class: 'hs-tools-pd', aria: { label: provider.name } }, ...parts);
    return detail;
  }

  // ---------- keys ----------
  function keysForm(state, provider, entries, allowed) {
    const agent = state.profile;
    const fields = [];
    const errorBox = h('div', { class: 'hs-tools-keys-error', hidden: true });
    const rowsEl = h('div', { class: 'hs-tools-keys' });
    let altHeader = false;
    for (const entry of entries) {
      if (entry.alt && !altHeader) {
        altHeader = true;
        rowsEl.append(h('p', { class: 'hs-tools-keys-sub', text: t('keysAltTitle') }));
      }
      // Hermes reads a blank key as "leave unchanged" (tools.py 644-687), so a saved key has no Clear here.
      const input = kit.secretInput({ isSet: entry.isSet, placeholder: t('keyPlaceholder'), clearable: false });
      input.input.setAttribute('aria-label', t('keyAria', { prompt: entry.prompt, key: entry.key }));
      kit.disableForReadOnly(input);
      const help = h('span', { class: 'hs-tools-key-help' }, h('code', { class: 'hs-tools-key-name', text: entry.key, title: entry.isSet ? t('keySaved') : t('keyNotSet') }));
      const field = kit.field({ label: entry.prompt, control: input });
      const link = model.isOpenableUrl(entry.url)
        ? kit.button({ label: t('getKey'), kind: 'plain', size: 'small', icon: 'external', onClick: () => openLink(entry.url) })
        : null;
      const foot = h('div', { class: 'hs-tools-key-foot' }, help, link?.el);
      field.el.append(foot);
      rowsEl.append(field.el);
      fields.push({ entry, input, field });
    }
    const save = kit.button({ label: t('saveKeys'), kind: 'secondary', size: 'small', icon: 'key', onClick: () => { void saveKeys(state, fields, allowed, save, errorBox); } });
    kit.disableForReadOnly(save);
    const footer = h('div', { class: 'hs-tools-keys-foot' }, h('p', { class: 'hs-tools-note', text: t('keysNote', { agent }) }), save.el);
    state.keyFields = fields;
    return h('section', { class: 'hs-tools-keys-box', aria: { label: t('keysTitle') } },
      h('h4', { class: 'hs-tools-sub-title', text: t('keysTitle') }), errorBox, rowsEl, footer);
  }

  function openLink(url) {
    if (!model.isOpenableUrl(url)) return;
    const call = globalThis.HSNative?.call?.('shell.openExternal', { url });
    if (call && typeof call.catch === 'function') call.catch((error) => ctx.toast({ kind: 'warning', title: t('linkFailed'), detail: String(error?.message || '') }));
  }

  async function saveKeys(state, fields, allowed, button, errorBox) {
    if (ctx.readOnly) return;
    errorBox.hidden = true;
    errorBox.replaceChildren();
    const values = {};
    for (const { entry, input } of fields) {
      if (input.cleared) continue;
      if (input.value) values[entry.key] = input.value;
    }
    const env_ = model.envPayload(values, allowed);
    if (!Object.keys(env_).length) {
      fields[0]?.field.setError(t('keysNothingTyped'));
      return;
    }
    for (const { field } of fields) field.setError(null);
    button.setBusy(true);
    try {
      const res = await ctx.api.rest(`/api/tools/toolsets/${encodeURIComponent(state.name)}/env`, { method: 'PUT', profile: state.profile, body: { env: env_ } });
      const saved = Array.isArray(res?.saved) ? res.saved.length : Object.keys(env_).length;
      const skipped = Array.isArray(res?.skipped) ? res.skipped.length : 0;
      ctx.toast({ kind: 'success', title: t('keysSaved', { count: saved, agent: state.profile }), detail: skipped ? t('keysSkipped', { count: skipped }) : '' });
      for (const { input } of fields) input.reset();
      env.afterWrite({ delay: 0 });
      await loadConfig(state, { force: true });
    } catch (error) {
      if (env.isAbort(error)) return;
      // A locked or package-managed key (409) and Hermes' refusals stay next to the fields (DESIGN §4.19).
      errorBox.replaceChildren(kit.infoCallout({ tone: 'danger', title: t('keysRefused'), text: messageOf(error) || kit.errorTitle(error) }));
      errorBox.hidden = false;
    } finally {
      button.setBusy(false);
    }
  }

  // ---------- models ----------
  function modelsSection(state, provider) {
    const box = h('section', { class: 'hs-tools-models', aria: { label: t('modelLabel') } }, h('h4', { class: 'hs-tools-sub-title', text: t('modelLabel') }));
    const body = h('div', { class: 'hs-tools-models-body' });
    box.append(body);
    if (!provider.active) {
      body.append(h('p', { class: 'hs-tools-note', text: t('modelPickProvider', { provider: provider.name }) }));
      return box;
    }
    if (!env.allows('B2')) {
      env.skip(`models:${state.name}`);
      body.append(kit.readOnlyState({ tier: 'B2', host: model.CONFIG_HOST, what: 'outbound' }));
      return box;
    }
    if (state.models && state.models.provider === provider.name) {
      body.append(modelsBody(state, provider, state.models));
      return box;
    }
    if (state.modelsError) {
      body.append(kit.errorState({ error: state.modelsError, onRetry: () => { state.modelsError = null; renderSetup(state); } }));
      return box;
    }
    body.append(kit.skeleton({ kind: 'rows', count: 1 }));
    void loadModels(state, provider);
    return box;
  }

  async function loadModels(state, provider) {
    try {
      const payload = await env.read(`/api/tools/toolsets/${encodeURIComponent(state.name)}/models`, { profile: state.profile, query: { provider: provider.name } });
      if (current !== state || state.focus !== provider.name) return;
      state.models = { ...model.normaliseModels(payload), provider: provider.name };
      state.modelsError = null;
    } catch (error) {
      if (current !== state || env.isAbort(error)) return;
      state.modelsError = error;
    }
    renderSetup(state);
  }

  function modelsBody(state, provider, models) {
    if (!models.has) return h('p', { class: 'hs-tools-note', text: t('modelNone') });
    const chosen = model.chosenModel(models);
    const items = models.models.map((item) => ({ id: item.id, title: item.price ? t('modelItem', { name: item.display, price: item.price }) : item.display }));
    const metaEl = h('p', { class: 'hs-tools-note' });
    const describe = (id) => {
      const item = models.models.find((entry) => entry.id === id);
      metaEl.textContent = item ? [item.strengths, item.speed, item.price].filter(Boolean).join(' · ') : '';
      metaEl.hidden = !metaEl.textContent;
    };
    const picker = kit.popup({
      label: t('modelLabel'), items, value: chosen || undefined, ariaLabel: t('modelLabel'),
      onChange: (id) => { void setModel(state, provider, id, picker, chosen); describe(id); },
    });
    kit.disableForReadOnly(picker);
    describe(chosen);
    const note = models.current ? null : h('p', { class: 'hs-tools-note', text: t('modelDefaultNote') });
    return h('div', { class: 'hs-tools-model' }, picker.el, metaEl, note);
  }

  async function setModel(state, provider, id, picker, previous) {
    if (ctx.readOnly) return;
    const toolset = env.row(state.name)?.label || state.name;
    try {
      const res = await ctx.api.rest(`/api/tools/toolsets/${encodeURIComponent(state.name)}/model`, { method: 'PUT', profile: state.profile, body: { model: id, provider: provider.name } });
      const item = state.models?.models.find((entry) => entry.id === (res?.model || id));
      ctx.toast({ kind: 'success', title: t('modelSet', { toolset, model: item?.display || id }) });
      if (state.models) state.models.current = String(res?.model || id);
    } catch (error) {
      if (env.isAbort(error)) return;
      if (previous) picker.set(previous);
      ctx.toast({ kind: 'error', title: t('modelFailed'), detail: messageOf(error) || kit.errorTitle(error) });
    }
  }

  // ---------- open / sync ----------
  function open(row) {
    if (!row) return;
    const gen = ++seq;
    const { node, state } = build(row, gen);
    current = state;
    insp.open(node, { title: row.label });
    void loadConfig(state);
  }

  return {
    open,
    reload() {
      if (current && insp.isOpen()) void loadConfig(current, { force: true });
    },
    onClosed() { current = null; },
    /** The page is shown again: finish a provider or model read that hiding the page cut short. */
    resume() {
      if (!current || !insp.isOpen()) return;
      if (!current.config && !current.error) void loadConfig(current);
      else if (current.config && model.MODEL_TOOLSETS.includes(current.name) && !current.models && !current.modelsError) renderSetup(current);
    },
    /** The list reloaded: mirror the row's switch and badges; close when the toolset is gone or the agent changed. */
    onRows() {
      if (!current || !insp.isOpen()) return;
      const row = env.row(current.name);
      if (!row || current.profile !== env.profile()) { insp.close(); return; }
      this.syncRow(row);
    },
    syncRow(row) {
      if (!current || current.name !== row.name || !insp.isOpen()) return;
      if (current.sw.checked !== row.enabled) current.sw.set(row.enabled);
      current.badges.replaceChildren(...badgesFor(row));
      current.byline.textContent = bylineText(row);
      if (current.config && !current.config.hasCategory) renderSetup(current);
    },
    /** A setup install finished for this toolset: re-read its providers. */
    afterSetup(toolset) {
      if (current && insp.isOpen() && (!toolset || current.name === toolset)) void loadConfig(current, { force: true });
    },
    current: () => (insp.isOpen() && current ? current.name : null),
    errors() {
      errors.length = 0;
      if (current?.error) errors.push(`config:${current.error.kind || 'error'}`);
      if (current?.modelsError) errors.push(`models:${current.modelsError.kind || 'error'}`);
      return [...errors];
    },
    debug() {
      if (!current) return null;
      const config = current.config;
      return {
        name: current.name,
        profile: current.profile,
        configLoaded: Boolean(config),
        hasCategory: config ? config.hasCategory : null,
        providers: config ? config.providers.map((p) => `${p.name}:${p.status}${p.active ? ':active' : ''}`) : [],
        active: config?.active || '',
        focus: current.focus,
        keys: current.keyFields ? current.keyFields.map((f) => `${f.entry.key}:${f.entry.isSet ? 'set' : 'unset'}`) : [],
        models: current.models ? { count: current.models.models.length, chosen: model.chosenModel(current.models) } : null,
        readOnlySkipped: !env.allows(model.configNeed(current.name)),
      };
    },
  };
}
