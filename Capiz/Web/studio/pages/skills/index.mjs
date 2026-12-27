// Capiz › Skills (DESIGN §6.3, BUILD-PLAN §7 P-skills). Two tabs in one page frame:
//   Installed — GET /api/skills?profile= grouped by category, switches (PUT /api/skills/toggle), protect (PUT
//               /api/skills/lock), an inspector with SKILL.md, Edit/Archive (/api/learning/node) and hub Uninstall.
//   Get more  — GET /api/skills/hub/official?profile= (local), an opt-in updates check, an opt-in search of other
//               sources behind a disclosure, and install after a scan (preview + scan → install → action poll).
// Every call names the agent explicitly (?profile=, default included; skills-tools §0.2). Read-only test: reads at
// Tier A only; writes, scans, searches and update checks are never sent (BUILD-PLAN §8.2-8.3).

import { isAbort } from '../../api.mjs';
import * as model from './model.mjs';
import { createInstalledView } from './installed.mjs';
import { createHubView } from './hub.mjs';
import { createSkillInspector } from './inspector.mjs';
import { createTasks, openInstallSheet } from './install-sheet.mjs';

export const page = Object.freeze({
  id: 'skills',
  title: 'Skills',
  icon: 'skills',
  scope: 'profile',
  tabs: Object.freeze([
    Object.freeze({ id: 'installed', title: 'Installed' }),
    Object.freeze({ id: 'hub', title: 'Get more' }),
  ]),
  defaultTab: 'installed',
});

const STALE_MS = 5 * 60 * 1000;
const CHANGE_DEBOUNCE_MS = 2000;

/** Per-agent data shared by both tabs and the inspector. Loads are generation-checked so a scope switch wins. */
function createData(ctx) {
  const listeners = new Set();
  const blank = () => ({ profile: null, loaded: false, loading: null, error: null, at: 0, gen: 0 });
  const d = {
    skills: { ...blank(), rows: [] },
    official: { ...blank(), entries: [] },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(kind) { for (const fn of [...listeners]) { try { fn(kind); } catch (error) { console.warn('Capiz skills: listener failed', error); } } },
    reset() {
      for (const key of ['skills', 'official']) {
        const slot = d[key];
        slot.gen += 1;
        Object.assign(slot, { profile: null, loaded: false, loading: null, error: null, at: 0, again: false });
        if (key === 'skills') slot.rows = []; else slot.entries = [];
      }
    },
    load(key, { force = false } = {}) {
      const slot = d[key];
      const profile = ctx.scope.get();
      if (slot.profile !== profile) {
        slot.gen += 1;
        Object.assign(slot, { profile, loaded: false, loading: null, error: null, at: 0, again: false });
        if (key === 'skills') slot.rows = []; else slot.entries = [];
      }
      if (slot.loading) {
        // A forced reload asked for while one is in flight (a write landed meanwhile) runs once more afterwards.
        if (force) slot.again = true;
        return slot.loading;
      }
      if (slot.loaded && !force) return Promise.resolve(slot);
      const gen = ++slot.gen;
      const path = key === 'skills' ? '/api/skills' : '/api/skills/hub/official';
      const promise = (async () => {
        try {
          const payload = await ctx.api.rest(path, { profile, signal: ctx.signal });
          if (gen !== slot.gen) return slot;
          if (key === 'skills') slot.rows = model.normaliseSkills(payload);
          else slot.entries = model.normaliseOfficial(payload);
          slot.loaded = true;
          slot.error = null;
          slot.at = Date.now();
        } catch (error) {
          if (gen !== slot.gen) return slot;
          if (isAbort(error)) { slot.loading = null; return slot; }
          slot.error = error;
        }
        if (gen === slot.gen) slot.loading = null;
        d.emit(key);
        if (slot.again && gen === slot.gen) {
          slot.again = false;
          return d.load(key, { force: true });
        }
        return slot;
      })();
      slot.loading = promise;
      return promise;
    },
    patchSkill(name, partial) {
      const row = d.skills.rows.find((item) => item.name === name);
      if (row) Object.assign(row, partial);
      return row;
    },
    skill(name) { return d.skills.rows.find((item) => item.name === name) || null; },
  };
  return d;
}

/** The header Activity chip, shared by bulk switches and hub actions (DESIGN §3.2). */
function createActivity(frame) {
  const items = new Map();
  const sync = () => {
    const list = [...items.values()];
    const last = list[list.length - 1];
    frame.setActivity(list.length, last?.onClick || null, last?.label || '');
  };
  return {
    set(id, label, onClick = null) { items.set(id, { label, onClick }); sync(); },
    clear(id) { items.delete(id); sync(); },
    get count() { return items.size; },
  };
}

export async function mount(root, ctx) {
  const { kit, t, fmt } = ctx;
  const state = { tab: page.defaultTab, visible: false, stale: { installed: false, hub: false }, skipped: new Set(), errors: [] };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  let changeTimer = 0;

  const frame = kit.pageFrame({
    page: 'skills',
    title: t('title'),
    subtitle: t('loadingSubtitle'),
    icon: 'skills',
    scope: ctx.scope,
    tabs: [{ id: 'installed', title: t('tabInstalled') }, { id: 'hub', title: t('tabHub') }],
    tab: state.tab,
    onTab: (id) => { void showTab(id, {}); ctx.noteTab?.(id); },
    overflow: () => views[state.tab]?.overflow?.() || [],
    onOverflow: (id) => views[state.tab]?.onOverflow?.(id),
    onRefresh: () => { void refresh({ reason: 'manual' }); },
    layout: 'l1',
  });
  root.append(frame.root);

  const data = createData(ctx);
  const insp = kit.inspector(frame, { onClose: () => { for (const view of Object.values(views)) view.onInspectorClosed?.(); } });
  const activity = createActivity(frame);

  const env = {
    ctx, kit, t, c: ctx.common, fmt, frame, insp, data, model, activity, isAbort,
    profile: () => ctx.scope.get(),
    allows: (need) => model.tierAllows(ctx.readOnly, ctx.readOnlyTier, need),
    skip(key) { state.skipped.add(key); },
    provLabel: (prov) => ({ bundled: t('provBundled'), hub: t('provHub'), agent: t('provAgent'), external: t('provExternal') }[prov] || t('provAgent')),
    trustWord: (trust) => ({ builtin: t('trustBuiltin'), trusted: t('trustTrusted') }[trust] || t('trustCommunity')),
    showTab: (id, params = {}) => { void showTab(id, params); ctx.noteTab?.(id); },
    updateHeader,
    /** After this page changed skills (toggle, install, edit…): refetch soon, coalesced. */
    afterWrite({ official = false, delay = 500 } = {}) {
      clearTimeout(env._writeTimer);
      env._writeTimer = setTimeout(() => {
        void data.load('skills', { force: true });
        if (official && data.official.loaded) void data.load('official', { force: true });
      }, delay);
    },
    openInstall: (entry) => openInstallSheet(env, entry),
  };
  env.tasks = createTasks(env);
  env.skillInspector = createSkillInspector(env);
  const views = { installed: createInstalledView(env), hub: createHubView(env) };
  env.installed = views.installed;

  function updateHeader() {
    const agent = env.profile();
    if (state.tab === 'installed') {
      const s = data.skills;
      if (s.loaded) {
        const counts = model.skillCounts(s.rows);
        frame.setSubtitle(t('subtitle', { skills: t('skillsCount', { count: counts.total }), on: fmt.num(counts.on), agent }));
      } else frame.setSubtitle(s.error ? t('plainSubtitle', { agent }) : t('loadingSubtitle')); // keeps the header height steady (w1check)
      frame.setFreshness(s.loading && s.loaded ? 'updating' : (s.at ? new Date(s.at) : null));
    } else {
      frame.setSubtitle(t('hubSubtitle', { agent }));
      const o = data.official;
      frame.setFreshness(o.loading && o.loaded ? 'updating' : (o.at ? new Date(o.at) : null));
    }
  }

  const offData = data.onChange((kind) => {
    for (const view of Object.values(views)) view.onData?.(kind);
    env.skillInspector.onData?.(kind);
    updateHeader();
  });

  async function showTab(id, params = {}) {
    const next = views[id] ? id : page.defaultTab;
    if (next !== state.tab && insp.isOpen()) insp.close();
    state.tab = next;
    frame.setTab(next);
    for (const [key, view] of Object.entries(views)) view.el.hidden = key !== next;
    frame.setToolbar(views[next].toolbar());
    frame.setPrimary(views[next].primary());
    updateHeader();
    const slot = next === 'installed' ? data.skills : data.official;
    const force = state.stale[next] || (slot.loaded && Date.now() - slot.at > STALE_MS);
    state.stale[next] = false;
    await views[next].show(params, { force });
    updateHeader();
  }

  const offScope = ctx.scope.onChange(() => {
    if (insp.isOpen()) insp.close();
    data.reset();
    for (const view of Object.values(views)) view.onScope?.();
    updateHeader();
    if (state.visible) void showTab(state.tab, {});
    else { state.stale.installed = true; state.stale.hub = true; }
  });

  // skills.changed is global (no agent named): refetch what this page shows, debounced (DESIGN §6.3).
  ctx.events.on('skills.changed', () => {
    if (!state.visible) { state.stale.installed = true; state.stale.hub = true; return; }
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      void data.load('skills', { force: true });
      if (data.official.loaded) void data.load('official', { force: true });
      env.skillInspector.invalidateDoc?.();
    }, CHANGE_DEBOUNCE_MS);
  });

  async function refresh() {
    frame.setFreshness('updating');
    env.skillInspector.invalidateDoc?.();
    const jobs = [data.load('skills', { force: true })];
    if (state.tab === 'hub' || data.official.loaded) jobs.push(data.load('official', { force: true }));
    await Promise.all(jobs);
    updateHeader();
  }

  let firstShow = true;
  return {
    async show({ tab, params = {} } = {}) {
      state.visible = true;
      try {
        await showTab(tab || state.tab, params || {});
      } finally {
        env.tasks.resume();
        if (firstShow) { firstShow = false; resolveReady(); }
      }
    },
    hide() {
      state.visible = false;
      clearTimeout(changeTimer);
      clearTimeout(env._writeTimer);
      env.tasks.pause();
      for (const view of Object.values(views)) view.hide?.();
    },
    refresh,
    ready,
    /**
     * fix2 (recheck-2): Hermes stopped serving these agents (deleted or renamed, in Capiz or outside it). Rows read for
     * one of them are dropped at once (no stale switches); the shared scope moves on by itself (api scope.reconcile)
     * and the page reads the new agent through its scope listener.
     */
    forgetAgents(names = []) {
      const gone = new Set((Array.isArray(names) ? names : []).map((name) => String(name || '').trim()).filter(Boolean));
      if (![data.skills.profile, data.official.profile].some((profile) => gone.has(profile))) return false;
      if (insp.isOpen()) insp.close();
      data.reset();
      env.skillInspector.invalidateDoc?.();
      for (const view of Object.values(views)) view.onScope?.();
      updateHeader();
      if (state.visible) void showTab(state.tab, {});
      else { state.stale.installed = true; state.stale.hub = true; }
      return true;
    },
    debugState() {
      const counts = model.skillCounts(data.skills.rows);
      const errors = [];
      if (data.skills.error) errors.push(`skills:${data.skills.error.kind || 'error'}`);
      if (data.official.error) errors.push(`official:${data.official.error.kind || 'error'}`);
      for (const view of Object.values(views)) errors.push(...(view.errors?.() || []));
      return {
        profile: env.profile(),
        tab: state.tab,
        loaded: state.tab === 'installed' ? data.skills.loaded : data.official.loaded,
        counts: {
          skills: counts.total,
          on: counts.on,
          off: counts.off,
          hub: counts.hub,
          locked: counts.locked,
          official: data.official.entries.length,
          ...(views[state.tab].counts?.() || {}),
        },
        selected: views[state.tab].selected?.() || env.skillInspector.current?.() || null,
        inspector: insp.isOpen(),
        errors,
        readOnlySkipped: [...state.skipped],
        tasks: env.tasks.list(),
        activity: activity.count,
      };
    },
    unmount() {
      offScope();
      offData();
      clearTimeout(changeTimer);
      clearTimeout(env._writeTimer);
      env.tasks.stop();
      for (const view of Object.values(views)) view.unmount?.();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
