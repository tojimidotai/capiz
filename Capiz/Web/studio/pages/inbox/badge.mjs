// Capiz › Inbox badge (BUILD-PLAN §4.4, DESIGN §2.2): unread routine results summed over every served agent
// → an accent count (99+ cap in the shell). One `inbox.list {profile, limit:200}` per agent (Tier A read; the same
// call the page makes). The lists also feed the shared "new result" notices (watch.mjs), so a result that arrives
// while the Inbox page was never opened still gets its notification. A Hermes without the Inbox (-32601 everywhere)
// hides the badge. The page sets the badge itself after every load, so it stays fresh while open.
// Stage 3 (D1 s3-adopt, EXTRAS §E4.6): `watchWhileHidden` keeps this poll (and its notices) running while the window is
// hidden, minimised or covered, only when Settings › Desktop › "Routine results and Inbox" is on (the shell decides).

import { normaliseList, applyPending, prunePending, badgeFor, LIST_LIMIT } from './model.mjs';
import { observe, keepProfiles, pending } from './watch.mjs';
import { pageStrings } from '../../i18n.mjs';
import STRINGS from './strings.mjs';

const t = pageStrings('inbox', STRINGS);

export default {
  id: 'inbox',
  intervalMs: 120_000,
  events: ['sessions.changed'],
  watchWhileHidden: { kind: 'results', intervalMs: 120_000 },
  async compute({ api, profiles, signal }) {
    const names = Array.isArray(profiles) && profiles.length ? profiles : ['default'];
    const startedAt = Date.now();
    const results = await Promise.all(names.map(async (profile) => {
      try {
        const payload = await api.rpc('inbox.list', { limit: LIST_LIMIT }, { profile, signal, timeoutMs: 15_000 });
        return { profile, ...normaliseList(payload, profile) };
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        return { profile, error };
      }
    }));
    keepProfiles(names);
    const ok = results.filter((result) => !result.error);
    for (const result of ok) observe(result.profile, result.items);
    if (!ok.length) return { count: null, tone: 'accent', dot: false, label: '' };
    // The page's marks still in flight count; one it settled before these calls started is already in Hermes' answer
    // (a copy is pruned: the page prunes its own map after its own loads).
    const marks = prunePending(new Map(pending), startedAt, ok.map((result) => result.profile));
    const total = ok.reduce((n, result) => n + applyPending(result.items, marks).filter((item) => item.unread).length, 0);
    return { ...badgeFor(total), label: total ? t('badgeLabel', { count: total }) : '' };
  },
};
