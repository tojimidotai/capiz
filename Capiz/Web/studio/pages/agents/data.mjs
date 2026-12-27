// Capiz › Agents: the page's reads (one cache per agent). Every read here is on the read-only Tier A list
// (BUILD-PLAN §8.2/8.3) except `options` (model.options, Tier B2), which callers skip below B2.
//
// The page keeps its own AbortController (aborted on hide/unmount only), as the shell now does for ctx.signal (it
// used to renew it on every show() of a visible page; w1check).
//
// GET /api/config is secret-bearing (routines-agents K9): only the approvals and memory sections are kept, nothing is
// logged, cached beyond those two sections or shown raw.

import { isAbort } from '../../api.mjs';

const TTL_MS = 60_000;

export function createData(ctx) {
  const api = ctx.api;
  let controller = new AbortController();
  const entries = new Map(); // `${name}\u0000${key}` → { promise?, value?, error?, at, gen }
  let generation = 0;

  const signal = () => controller.signal;
  const keyOf = (name, key) => `${name}\u0000${key}`;
  const enc = (value) => encodeURIComponent(value);

  const fetchers = {
    describe: (name, s) => api.rpc('profiles.describe', { name }, { signal: s }),
    soul: (name, s) => api.rest(`/api/profiles/${enc(name)}/soul`, { signal: s }),
    setup: (name, s) => api.rest(`/api/profiles/${enc(name)}/setup-command`, { signal: s }),
    skills: (name, s) => api.rest('/api/skills', { profile: name, signal: s }),
    toolsets: (name, s) => api.rest('/api/tools/toolsets', { profile: name, signal: s }),
    mcp: (name, s) => api.rpc('mcp.servers.list', {}, { profile: name, signal: s }),
    routines: (name, s) => api.rest('/api/cron/jobs', { profile: name, signal: s }).then((rows) => (Array.isArray(rows) ? rows : [])),
    memory: (name, s) => api.rest('/api/memory', { profile: name, signal: s }).then((doc) => ({ active: doc && typeof doc.active === 'string' ? doc.active : '' })),
    config: (name, s) => api.rest('/api/config', { profile: name, signal: s }).then((doc) => ({
      approvals: doc && typeof doc.approvals === 'object' && doc.approvals ? { mode: typeof doc.approvals.mode === 'string' ? doc.approvals.mode : '' } : {},
      memory: doc && typeof doc.memory === 'object' && doc.memory
        ? { memory_enabled: doc.memory.memory_enabled !== false, user_profile_enabled: doc.memory.user_profile_enabled !== false }
        : {},
    })),
    issues: (name, s) => api.rest('/api/config/issues', { profile: name, signal: s }),
    schema: (name, s) => api.rest('/api/config/schema', { profile: name, signal: s }).then((doc) => ({
      fields: { 'approvals.mode': doc?.fields?.['approvals.mode'] || null },
    })),
    aux: (name, s) => api.rest('/api/model/auxiliary', { profile: name, signal: s }),
    moa: (name, s) => api.rest('/api/model/moa', { profile: name, signal: s }),
    options: (name, s) => api.rpc('model.options', {}, { profile: name, signal: s }),
    avatar: (name, s) => api.rpc('profiles.get_asset', { name, asset: 'avatar' }, { signal: s })
      .then((answer) => (answer?.found && typeof answer.data === 'string' && /^data:image\/(png|jpeg|webp);base64,/i.test(answer.data) ? answer.data : null)),
  };

  function start(name, key, attempt = 0) {
    const id = keyOf(name, key);
    const gen = generation;
    const previous = entries.get(id);
    const s = signal();
    const promise = Promise.resolve().then(() => fetchers[key](name, s)).then((value) => {
      const current = entries.get(id);
      if (current?.promise === promise) entries.set(id, { value, at: Date.now(), gen });
      return value;
    }, (error) => {
      const current = entries.get(id);
      if (isAbort(error) && attempt === 0 && !s.aborted) return start(name, key, 1);
      if (current?.promise === promise) {
        if (isAbort(error)) {
          if (previous && 'value' in previous) entries.set(id, previous); else entries.delete(id);
        } else {
          const last = previous && 'value' in previous ? previous.value : previous?.stale;
          entries.set(id, { error, at: Date.now(), gen, ...(last !== undefined ? { stale: last } : {}) });
        }
      }
      throw error;
    });
    entries.set(id, { promise, at: previous?.at || 0, gen, ...(previous && 'value' in previous ? { value: previous.value } : {}), ...(previous && 'stale' in previous ? { stale: previous.stale } : {}) });
    return promise;
  }

  return {
    /** A read for one agent; shares an in-flight read; force re-reads; cached values live TTL_MS. */
    get(name, key, { force = false, ttl = TTL_MS } = {}) {
      if (!fetchers[key]) return Promise.reject(new Error(`Unknown agents read: ${key}`));
      const entry = entries.get(keyOf(name, key));
      if (entry?.promise) return entry.promise;
      if (!force && entry && 'value' in entry && entry.gen === generation && Date.now() - entry.at < ttl) return Promise.resolve(entry.value);
      return start(name, key);
    },
    /** Settled reads: { key: { value } | { error } }. */
    async many(name, keys, opts = {}) {
      const results = await Promise.allSettled(keys.map((key) => this.get(name, key, opts)));
      const out = {};
      keys.forEach((key, index) => {
        const result = results[index];
        if (result.status === 'fulfilled') { out[key] = { value: result.value }; return; }
        // A failed re-read keeps showing the last good value (dimmed by the page's offline state), not a blank.
        const entry = entries.get(keyOf(name, key));
        out[key] = entry && 'stale' in entry ? { value: entry.stale, error: result.reason, stale: true } : { error: result.reason };
      });
      return out;
    },
    peek(name, key) {
      const entry = entries.get(keyOf(name, key));
      return entry && 'value' in entry ? entry.value : undefined;
    },
    errorOf(name, key) {
      return entries.get(keyOf(name, key))?.error || null;
    },
    at(name, key) {
      return entries.get(keyOf(name, key))?.at || 0;
    },
    /** Forget reads (all keys of an agent when keys is empty) so the next get re-reads. */
    invalidate(name, ...keys) {
      const list = keys.flat();
      for (const id of [...entries.keys()]) {
        const [entryName, entryKey] = id.split('\u0000');
        if (name && entryName !== name) continue;
        if (list.length && !list.includes(entryKey)) continue;
        const entry = entries.get(id);
        if (entry && !entry.promise) entries.delete(id);
        else if (entry) entry.gen = -1;
      }
    },
    /** Everything is stale (manual refresh): cached values stay visible until the re-read lands. */
    bump() { generation += 1; },
    forget(name) {
      for (const id of [...entries.keys()]) if (id.startsWith(`${name}\u0000`)) entries.delete(id);
    },
    /** The roster: GET /api/profiles + profiles.list {include_sessions:true}, both settled. */
    async roster() {
      const s = signal();
      const [rest, rpc] = await Promise.allSettled([
        api.rest('/api/profiles', { profile: api.launch(), signal: s }),
        api.rpc('profiles.list', { include_sessions: true }, { signal: s }),
      ]);
      return {
        rest: rest.status === 'fulfilled' ? rest.value : null,
        restError: rest.status === 'rejected' ? rest.reason : null,
        rpc: rpc.status === 'fulfilled' ? rpc.value : null,
        rpcError: rpc.status === 'rejected' ? rpc.reason : null,
      };
    },
    signal,
    /** Hide/unmount: stop reads in flight; the next show starts a fresh controller. */
    abort() {
      try { controller.abort(); } catch { /* ignore */ }
      for (const [id, entry] of entries) if (entry.promise) { if ('value' in entry) entries.set(id, { value: entry.value, at: entry.at, gen: entry.gen }); else entries.delete(id); }
      controller = new AbortController();
    },
  };
}
