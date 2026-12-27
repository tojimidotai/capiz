// Capiz › Hermes Market: the page's data (catalog, installed plugins, auto-update, inspect verdicts, running
// installs), per agent, shared by Discover, Installed and the flows. Calls (market-plugins-kanban §2-4):
//   GET /api/dashboard/plugins/catalog?profile=   (≈7 MB live, 90 s; once per agent per session, ⌘R refetches)
//   plugins.manage {action:'list'}                 (90 s)        plugins.manage {action:'auto_update'} (read, Tier A)
// Read-only test (BUILD-PLAN §8): the catalog and the list are Tier B1 reads (Hermes may download a fresh catalog from
// hermes-assets.nousresearch.com), so at Tier A they are never sent and the views show the read-only state.

import { normalizeCatalog } from './catalog-model.mjs';
import { normalizeInstalled } from './flow-model.mjs';

export const CATALOG_HOST = 'hermes-assets.nousresearch.com';

function isAbortError(error) {
  return Boolean(error) && (error.name === 'AbortError' || error.kind === 'aborted');
}

export function createMarketData(ctx) {
  const api = ctx.api;
  const catalogs = new Map();
  const installs = new Map();
  const autos = new Map();
  const inspects = new Map();
  const jobs = new Map();
  const listeners = new Set();

  const emit = (kind, profile, detail = null) => {
    for (const fn of [...listeners]) {
      try { fn(kind, profile, detail); } catch (error) { console.warn('Capiz market: listener failed', error); }
    }
  };

  /** True when Tier B1 reads may be sent (always outside the read-only test). */
  function outboundAllowed() {
    if (!api.readOnly) return true;
    return api.readOnlyTier === 'B1' || api.readOnlyTier === 'B2';
  }

  const rec = (map, profile) => {
    if (!map.has(profile)) map.set(profile, { status: 'idle', data: null, error: null, loadedAt: 0, promise: null, stale: false });
    return map.get(profile);
  };

  // ---------- catalog ----------
  function loadCatalog(profile, { force = false } = {}) {
    const record = rec(catalogs, profile);
    if (!outboundAllowed()) {
      record.status = 'readonly';
      record.error = null;
      emit('catalog', profile);
      return Promise.resolve(record);
    }
    if (record.promise) return record.promise;
    if (record.status === 'ready' && !force && !record.stale) return Promise.resolve(record);
    record.status = record.data ? 'refreshing' : 'loading';
    record.error = null;
    emit('catalog', profile);
    record.promise = api.rest('/api/dashboard/plugins/catalog', { profile, timeoutMs: 90_000 }).then((payload) => {
      record.data = normalizeCatalog(payload);
      record.status = 'ready';
      record.stale = false;
      record.loadedAt = Date.now();
      record.error = null;
    }, (error) => {
      if (isAbortError(error)) { record.status = record.data ? 'ready' : 'idle'; return; }
      record.error = error;
      record.status = error?.kind === 'readonly' ? 'readonly' : (record.data ? 'ready' : 'error');
    }).then(() => {
      record.promise = null;
      emit('catalog', profile);
      return record;
    });
    return record.promise;
  }

  /** Patch the catalog entry after an install / update / remove (the next ⌘R refetches the whole catalog). */
  function patchEntry(profile, name, patch) {
    const record = catalogs.get(profile);
    const entry = record?.data?.entries?.find((item) => item.name === name);
    if (!entry) return;
    Object.assign(entry, patch);
    record.stale = true;
    emit('entry', profile, { name });
  }

  // ---------- installed ----------
  function loadInstalled(profile, { force = false, quiet = false } = {}) {
    const record = rec(installs, profile);
    if (!outboundAllowed()) {
      record.status = 'readonly';
      record.error = null;
      emit('installed', profile);
      return Promise.resolve(record);
    }
    if (record.promise) return record.promise;
    if (record.status === 'ready' && !force) return Promise.resolve(record);
    if (!quiet || !record.data) record.status = record.data ? 'refreshing' : 'loading';
    record.error = null;
    emit('installed', profile);
    record.promise = api.rpc('plugins.manage', { action: 'list' }, { profile }).then((result) => {
      record.data = (Array.isArray(result?.plugins) ? result.plugins : []).map(normalizeInstalled).filter((row) => row.name);
      record.status = 'ready';
      record.loadedAt = Date.now();
      record.error = null;
    }, (error) => {
      if (isAbortError(error)) { record.status = record.data ? 'ready' : 'idle'; return; }
      record.error = error;
      record.status = error?.kind === 'readonly' ? 'readonly' : (record.data ? 'ready' : 'error');
    }).then(() => {
      record.promise = null;
      emit('installed', profile);
      return record;
    });
    return record.promise;
  }

  /** Replace one row with a refreshed AgentPluginRow (toggle and settings answers carry it). */
  function putRow(profile, raw) {
    const record = installs.get(profile);
    if (!record?.data || !raw) return null;
    const row = normalizeInstalled(raw);
    const index = record.data.findIndex((item) => item.key === row.key || item.name === row.name);
    if (index >= 0) record.data[index] = row; else record.data.push(row);
    emit('installed', profile);
    return row;
  }

  function setRows(profile, rawRows) {
    const record = rec(installs, profile);
    record.data = (Array.isArray(rawRows) ? rawRows : []).map(normalizeInstalled).filter((row) => row.name);
    record.status = 'ready';
    record.loadedAt = Date.now();
    record.error = null;
    emit('installed', profile);
  }

  function dropRow(profile, name) {
    const record = installs.get(profile);
    if (!record?.data) return;
    record.data = record.data.filter((row) => row.name !== name);
    emit('installed', profile);
  }

  function rows(profile) {
    return installs.get(profile)?.data || null;
  }

  /** The installed row for a catalog entry (sidecar catalog name first, then the plain name). */
  function rowForEntry(profile, entryName) {
    const list = rows(profile) || [];
    return list.find((row) => row.catalogName === entryName) || list.find((row) => row.name === entryName || row.key === entryName) || null;
  }

  // ---------- auto-update (a Tier A read) ----------
  function loadAuto(profile, { force = false } = {}) {
    const record = rec(autos, profile);
    if (record.promise) return record.promise;
    if (record.status === 'ready' && !force) return Promise.resolve(record);
    record.status = record.data ? 'refreshing' : 'loading';
    record.promise = api.rpc('plugins.manage', { action: 'auto_update' }, { profile }).then((result) => {
      record.data = { autoApply: result?.auto_apply === true, checkHours: Number(result?.check_hours) || 24 };
      record.status = 'ready';
      record.error = null;
    }, (error) => {
      if (isAbortError(error)) { record.status = record.data ? 'ready' : 'idle'; return; }
      record.error = error;
      record.status = record.data ? 'ready' : 'error';
    }).then(() => {
      record.promise = null;
      emit('auto', profile);
      return record;
    });
    return record.promise;
  }

  function setAuto(profile, result) {
    const record = rec(autos, profile);
    record.data = { autoApply: result?.auto_apply === true, checkHours: Number(result?.check_hours) || 24 };
    record.status = 'ready';
    emit('auto', profile);
  }

  // ---------- inspect verdicts (so the detail can say "Made for Hermes Desktop" after a check) ----------
  function rememberInspect(profile, name, sha, verdict) {
    inspects.set(`${profile}\n${name}\n${sha || ''}`, verdict);
    emit('inspect', profile, { name });
  }
  function inspectFor(profile, name, sha) {
    return inspects.get(`${profile}\n${name}\n${sha || ''}`) || null;
  }

  // ---------- running installs and updates ----------
  const jobName = (job) => job.entry?.name || job.row?.catalogName || job.row?.name || '';
  function addJob(job) { jobs.set(job.key, job); emit('jobs', job.profile, { name: jobName(job) }); }
  function dropJob(job) { if (jobs.get(job.key) === job) jobs.delete(job.key); emit('jobs', job.profile, { name: jobName(job) }); }
  /** A running job changed step (Checking → Installing → done): redraw its card and detail. */
  function touchJob(job) { emit('jobs', job.profile, { name: jobName(job) }); }
  function jobFor(profile, name) { return jobs.get(`install\n${profile}\n${name}`) || null; }
  function runningJobs() { return [...jobs.values()].filter((job) => job.running); }

  return {
    outboundAllowed,
    catalog: (profile) => rec(catalogs, profile),
    installed: (profile) => rec(installs, profile),
    auto: (profile) => rec(autos, profile),
    loadCatalog,
    loadInstalled,
    loadAuto,
    patchEntry,
    putRow,
    setRows,
    dropRow,
    rows,
    rowForEntry,
    setAuto,
    rememberInspect,
    inspectFor,
    addJob,
    dropJob,
    touchJob,
    jobFor,
    runningJobs,
    jobs,
    markStale(profile) {
      const c = catalogs.get(profile); if (c) c.stale = true;
    },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
