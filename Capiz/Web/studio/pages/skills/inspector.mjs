// Capiz › Skills › Installed › inspector (DESIGN §6.3): usage, the on switch, "Protect from automatic
// clean-up" (PUT /api/skills/lock), SKILL.md rendered or as source (GET /api/skills/content), the file path with
// Reveal in Finder, and the actions: Edit and Archive for agent-made/external skills (/api/learning/node, served by
// Hermes' learning routes), Uninstall for hub skills (POST /api/skills/hub/uninstall + action poll).

import { openSkillEditor } from './editor.mjs';

export function createSkillInspector(env) {
  const { ctx, kit, t, insp, data, model } = env;
  const h = kit.h;
  const docCache = new Map(); // `${profile}\n${name}` → { content, path } | { error }
  let current = null; // { name, profile, gen, enable, lock, docEl, pathEl, mode }
  let seq = 0;

  const canEdit = (row) => row.provenance === 'agent' || row.provenance === 'external';
  const canUninstall = (row) => row.provenance === 'hub';

  function sourceText(row) {
    return { bundled: t('inspSourceBundled'), hub: t('inspSourceHub'), agent: t('inspSourceAgent'), external: t('inspSourceExternal') }[row.provenance] || t('inspSourceAgent');
  }

  function usesText(row) {
    return row.usage ? t('inspUses', { count: row.usage }) : t('inspNeverUsed');
  }

  function badgesFor(row) {
    const list = [];
    if (model.isEssential(row.name)) list.push(kit.badge({ text: t('alwaysOn'), tone: 'accent' }));
    else if (!row.enabled) list.push(kit.badge({ text: t('offBadge') }));
    if (row.locked) list.push(kit.badge({ text: t('protectedBadge'), tone: 'outline-ok' }));
    return list;
  }

  // ---------- actions ----------
  async function archive(row) {
    if (ctx.readOnly) return;
    const agent = env.profile();
    const ok = await kit.confirm({
      title: t('archiveTitle', { name: row.name }),
      message: t('archiveMessage', { agent }),
      bullets: [t('archiveRestore', { name: row.name })],
      confirmLabel: t('archiveConfirm'),
      tone: 'destructive',
    });
    if (!ok) return;
    try {
      const res = await ctx.api.rest('/api/learning/node', { method: 'DELETE', profile: agent, body: { id: row.name } });
      ctx.toast({ kind: 'success', title: t('archived', { name: row.name }), detail: t('archiveRestore', { name: row.name }) });
      void res;
      if (current?.name === row.name) insp.close();
      docCache.clear();
      env.afterWrite({ official: true, delay: 0 });
    } catch (error) {
      if (env.isAbort(error)) return;
      ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
    }
  }

  async function uninstall(row) {
    if (ctx.readOnly) return;
    const agent = env.profile();
    const ok = await kit.confirm({
      title: t('uninstallTitle', { name: row.name }),
      message: t('uninstallMessage', { agent }),
      confirmLabel: t('uninstallConfirm'),
      tone: 'destructive',
    });
    if (!ok) return;
    try {
      const res = await ctx.api.rest('/api/skills/hub/uninstall', { method: 'POST', profile: agent, body: { name: row.name } });
      env.tasks.start({ kind: 'uninstall', action: String(res?.name || ''), profile: agent, title: t('uninstalling', { name: row.name }), name: row.name, sheet: false });
    } catch (error) {
      if (env.isAbort(error)) return;
      ctx.toast({ kind: 'error', title: t('uninstallFailed', { name: row.name }), detail: error?.message || kit.errorTitle(error) });
    }
  }

  function edit(row) {
    if (ctx.readOnly || !row || !canEdit(row)) return;
    void openSkillEditor(env, row, {
      onSaved: () => {
        docCache.clear();
        env.afterWrite({ delay: 0 });
        if (current?.name === row.name) void loadDoc(row, current.gen, { force: true });
      },
    });
  }

  /** Context-menu items (Installed rows) for the same actions. */
  function actionItems(row) {
    const ro = ctx.readOnly;
    const items = [];
    if (canEdit(row)) {
      items.push({ id: 'edit', title: t('edit'), enabled: !ro, onSelect: () => edit(row) });
      items.push({ id: 'archive', title: t('archive'), enabled: !ro, onSelect: () => archive(row) });
    }
    if (canUninstall(row)) items.push({ id: 'uninstall', title: t('uninstall'), enabled: !ro, onSelect: () => uninstall(row) });
    return items;
  }

  // ---------- SKILL.md ----------
  async function fetchDoc(profile, name, { force = false } = {}) {
    const key = `${profile}\n${name}`;
    if (!force && docCache.has(key)) return docCache.get(key);
    try {
      const res = await ctx.api.rest('/api/skills/content', { profile, query: { name }, signal: ctx.signal });
      const value = { content: String(res?.content ?? ''), path: String(res?.path || '') };
      docCache.set(key, value);
      return value;
    } catch (error) {
      if (env.isAbort(error)) throw error;
      return { error };
    }
  }

  function renderDoc(state) {
    if (!state.doc) return;
    const { content, error } = state.doc;
    if (error) {
      state.docEl.replaceChildren(error.kind === 'not_found'
        ? kit.infoCallout({ tone: 'neutral', icon: 'file', title: t('docMissing'), text: error.message || '' })
        : kit.errorState({ error, onRetry: () => { const row = data.skill(state.name); if (row) void loadDoc(row, state.gen, { force: true }); } }));
      state.pathRow.hidden = true;
      return;
    }
    if (state.mode === 'source') state.docEl.replaceChildren(kit.monoViewer({ lines: content.split('\n'), wrap: true }).el);
    else state.docEl.replaceChildren(kit.markdown(model.stripFrontmatter(content)));
    state.pathText.textContent = model.shortPath(state.doc.path);
    state.pathText.title = state.doc.path;
    state.pathRow.hidden = !state.doc.path;
  }

  async function loadDoc(row, gen, { force = false } = {}) {
    const state = current;
    if (!state || state.gen !== gen) return;
    state.docEl.replaceChildren(kit.skeleton({ kind: 'mono', count: 8 }));
    let doc;
    try { doc = await fetchDoc(state.profile, row.name, { force }); } catch { return; }
    if (!current || current.gen !== gen) return;
    state.doc = doc;
    renderDoc(state);
  }

  async function reveal(path) {
    try {
      if (!globalThis.HSNative?.call) throw new Error('');
      await globalThis.HSNative.call('shell.reveal', { path });
    } catch (error) {
      ctx.toast({ kind: 'warning', title: t('revealFailed'), detail: String(error?.message || '') });
    }
  }

  // ---------- build ----------
  function build(row, gen) {
    const agent = env.profile();
    const essential = model.isEssential(row.name);
    const enable = kit.toggle({
      checked: row.enabled, label: t('inspEnabled'), disabled: essential, disabledReason: essential ? t('alwaysOnReason') : '',
      onChange: (next) => env.installed.setEnabled(row.name, next),
    });
    if (!essential) kit.disableForReadOnly(enable);
    const lock = kit.toggle({ checked: row.locked, label: t('inspProtect'), onChange: (next) => env.installed.setLocked(row.name, next) });
    kit.disableForReadOnly(lock);
    const byline = h('p', { class: 'hs-skills-insp-byline', text: t('inspByline', { source: env.provLabel(row.provenance), uses: usesText(row) }) });
    const badges = h('div', { class: 'hs-skills-badges' }, ...badgesFor(row));
    const head = h('div', { class: 'hs-skills-insp-head' },
      kit.monogram(row.name, { size: 40, glyph: 'skills' }),
      h('div', { class: 'hs-skills-insp-titles' }, byline, badges));
    const description = row.description ? h('p', { class: 'hs-skills-insp-desc', text: row.description }) : null;
    const switches = kit.insetGroup({ rows: [
      kit.row({ leading: 'check', title: t('inspEnabled'), subtitle: essential ? t('alwaysOnReason') : t('inspEnabledHelp', { agent }), accessory: enable }),
      kit.row({ leading: 'lock', title: t('inspProtect'), subtitle: t('inspProtectHelp'), accessory: lock }),
    ] });

    const buttons = [];
    let note = '';
    if (canEdit(row)) {
      const editButton = kit.button({ label: t('edit'), icon: 'edit', onClick: () => edit(data.skill(row.name) || row) });
      const archiveButton = kit.button({ label: t('archive'), kind: 'destructive', icon: 'archive', onClick: () => archive(data.skill(row.name) || row) });
      kit.disableForReadOnly(editButton);
      kit.disableForReadOnly(archiveButton);
      buttons.push(editButton, archiveButton);
      note = t('learnedNote');
    } else if (canUninstall(row)) {
      const uninstallButton = kit.button({ label: t('uninstall'), kind: 'destructive', icon: 'trash', onClick: () => uninstall(data.skill(row.name) || row) });
      kit.disableForReadOnly(uninstallButton);
      buttons.push(uninstallButton);
      note = t('hubNote', { agent });
    } else if (row.provenance === 'bundled') {
      note = t('builtInNote');
    }
    const actions = h('div', { class: 'hs-skills-insp-actions' },
      buttons.length ? h('div', { class: 'hs-skills-actions' }, ...buttons) : null,
      note ? h('p', { class: 'hs-skills-note', text: note }) : null);

    const details = kit.insetGroup({ title: t('inspDetails'), rows: [
      kit.row({ kv: true, title: t('inspSource'), meta: sourceText(row) }),
      kit.row({ kv: true, title: t('inspCategory'), meta: model.categoryTitle(row.category, t('general')) }),
      kit.row({ kv: true, title: t('inspUsesLabel'), meta: ctx.fmt.num(row.usage) }),
      kit.row({ kv: true, title: t('inspCommand'), meta: h('code', { class: 'hs-skills-code', text: `/${row.name}` }) }),
    ] });

    const docEl = h('div', { class: 'hs-skills-doc-body' });
    const state = { name: row.name, profile: agent, gen, enable, lock, docEl, mode: 'rendered', doc: null, badges, byline };
    const docMode = kit.segmented({
      items: [{ id: 'rendered', title: t('docRendered') }, { id: 'source', title: t('docSource') }],
      value: 'rendered', role: 'radiogroup', ariaLabel: t('docTitle'),
      onChange: (id) => { state.mode = id; renderDoc(state); },
    });
    const pathText = h('span', { class: 'hs-skills-path-text' });
    const revealButton = kit.button({ label: t('reveal'), kind: 'plain', size: 'small', icon: 'reveal', onClick: () => { if (state.doc?.path) void reveal(state.doc.path); } });
    const pathRow = h('div', { class: 'hs-skills-path', hidden: true }, kit.icon('file', { size: 12 }), pathText, revealButton.el);
    state.pathText = pathText;
    state.pathRow = pathRow;
    const doc = h('section', { class: 'hs-skills-doc', aria: { label: t('docTitle') } },
      h('div', { class: 'hs-skills-doc-head' }, h('h3', { class: 'hs-skills-section-title', text: t('docTitle') }), docMode.el),
      docEl, pathRow);

    switches.el.classList.add('hs-skills-wrap');
    const node = h('div', { class: 'hs-skills-insp' }, head, description, switches.el, actions, details.el, doc);
    return { node, state };
  }

  function open(row) {
    if (!row) return;
    const gen = ++seq;
    const { node, state } = build(row, gen);
    current = state;
    insp.open(node, { title: row.name });
    void loadDoc(row, gen);
  }

  return {
    open,
    close() { if (current) insp.close(); },
    edit,
    archive,
    uninstall,
    actionItems,
    current: () => (insp.isOpen() && current ? current.name : null),
    /** The row's switch changed elsewhere (list or bulk): mirror it here. */
    syncRow(row) {
      if (!current || current.name !== row.name || !insp.isOpen()) return;
      if (current.enable.checked !== row.enabled) current.enable.set(row.enabled);
      if (current.lock.checked !== row.locked) current.lock.set(row.locked);
      current.badges.replaceChildren(...badgesFor(row));
    },
    onData(kind) {
      if (kind !== 'skills' || !current || !insp.isOpen()) return;
      const row = data.skill(current.name);
      if (!row) { insp.close(); return; }
      if (current.profile !== env.profile()) { insp.close(); return; }
      this.syncRow(row);
      current.byline.textContent = t('inspByline', { source: env.provLabel(row.provenance), uses: usesText(row) });
    },
    invalidateDoc() {
      docCache.clear();
      if (current && insp.isOpen()) {
        const row = data.skill(current.name);
        if (row) void loadDoc(row, current.gen, { force: true });
      }
    },
  };
}
