// Capiz: the System nav badge (DESIGN §2.2): a red dot when Hermes isn't running, its heartbeat is stale,
// it is restarting, or its health rollup (`overall`) isn't ok for any served agent. Reads: native gateway.status
// (control socket, local) and GET /api/status?profile=<agent> per served agent (Tier A in the read-only test).
// The page also updates the dot after every Overview read, so it stays fresh while the page is open.

import { needsAttention } from './model.mjs';
import { pageStrings } from '../../i18n.mjs';
import STRINGS from './strings.mjs';

const t = pageStrings('system', STRINGS);

export default {
  id: 'system',
  intervalMs: 120_000,
  events: ['platforms.changed', 'gateway.ready'],
  async compute({ api, profiles, signal }) {
    let native = null;
    if (globalThis.HSNative && typeof globalThis.HSNative.call === 'function') {
      try { native = await globalThis.HSNative.call('gateway.status', { refresh: true }); } catch { native = null; }
    }
    const names = Array.isArray(profiles) && profiles.length ? profiles : ['default'];
    const statuses = [];
    if (!native || String(native.state || '') === 'ready') {
      const results = await Promise.all(names.map(async (profile) => {
        try { return await api.rest('/api/status', { profile, signal, timeoutMs: 10_000 }); } catch (error) {
          if (error?.name === 'AbortError') throw error;
          return null;
        }
      }));
      statuses.push(...results.filter(Boolean));
      // Nothing answered although the control socket says ready: the listener is down.
      if (!statuses.length) return { count: null, tone: 'danger', dot: true, label: t('badgeLabel') };
    }
    const dot = needsAttention(native, statuses);
    return { count: null, tone: 'danger', dot, label: dot ? t('badgeLabel') : '' };
  },
};
