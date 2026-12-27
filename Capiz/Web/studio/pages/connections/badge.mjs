// Capiz: the Connections nav badge (DESIGN §2.2): pending DM pairing requests summed over the served agents,
// amber. Refreshed by the shell 8 s after boot, every 2 minutes while the window is visible and on pairing.changed.
// In the read-only test it reads nothing and stays hidden: GET /api/pairing takes the pairing store's lock (creates
// <home>/pairing/.lock) and prunes expired codes (BUILD-PLAN §8.3).

import { pendingTotal } from './pairing.mjs';
import { pageStrings } from '../../i18n.mjs';
import STRINGS from './strings.mjs';

const t = pageStrings('connections', STRINGS);
const label = (count) => t('badgeLabel', { count });

export default {
  id: 'connections',
  intervalMs: 120_000,
  events: ['pairing.changed'],
  async compute({ api, profiles, signal, readOnly }) {
    if (readOnly ?? api.readOnly) return { count: null, tone: 'warn', dot: false, label: '' };
    const count = await pendingTotal(api, profiles, { signal });
    if (count === null) return { count: null, tone: 'warn', dot: false, label: '' };
    return { count, tone: 'warn', dot: false, label: count ? label(count) : '' };
  },
};
