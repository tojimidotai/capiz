// Capiz › Kanban badge (BUILD-PLAN §4.4, DESIGN §2.2): running cards on the board Capiz has open → a neutral
// count; a card with a critical problem → a red dot instead. One GET /api/plugins/kanban/board?board=<remembered>
// (Tier A read; the board store is shared by every agent, `?profile=` is the page scope). Kanban off for this agent
// (404 "Plugin not found") or an archived board → no badge. The page also sets the badge after every board read.

import { pageStrings } from '../../i18n.mjs';
import { pageStore } from '../../store.mjs';
import { normaliseWorkflow } from './dnd.mjs';
import { normaliseBoard, badgeFor } from './model.mjs';
import STRINGS from './strings.mjs';

const t = pageStrings('kanban', STRINGS);
const store = pageStore('kanban');

export default {
  id: 'kanban',
  intervalMs: 120_000,
  events: [],
  async compute({ api, signal }) {
    const board = await store.get('board', '').catch(() => '');
    let raw;
    try {
      raw = await api.rest('/api/plugins/kanban/board', { query: { board: board || undefined }, signal, timeoutMs: 15_000 });
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      return { count: null, tone: 'neutral', dot: false, label: '' };
    }
    const result = badgeFor(normaliseBoard(raw, normaliseWorkflow(null)));
    const label = result.dot ? t('badgeCritical') : result.count ? t('badgeRunning', { count: result.count }) : '';
    return { count: result.count, tone: result.tone, dot: result.dot, label };
  },
};
