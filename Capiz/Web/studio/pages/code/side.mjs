// Capiz › Code: the side panel (VIEWS.md). One view at a time: the page of the project, the changed files, the
// checks that Capiz ran itself, and the versions and saved copies. The frame draws the panel, its divider and the buttons in the header.
//   side-preview · side-changes · side-checks · side-history · side-versions · side-draw (lines) · side-tools (shared parts) ·
//   side-model (pure logic)

import { createPreview } from './side-preview.mjs';
import { createChanges } from './side-changes.mjs';
import { createChecks } from './side-checks.mjs';
import { createHistory } from './side-history.mjs';
import { sideTools } from './side-tools.mjs';

/** From this window width on there is room for the page beside the conversation (CODE-DESIGN.md). */
const ROOM_FOR_BOTH = 1180;

export function create(ctx) {
  const { h, store, act, page, state } = ctx;
  const tools = sideTools(ctx);
  const views = { preview: createPreview(ctx, tools), changes: createChanges(ctx, tools), checks: createChecks(ctx, tools), history: createHistory(ctx, tools) };
  const el = h('div', { class: 'hs-code-side' }, ...Object.values(views).map((view) => view.el));
  let tab = '';
  let offered = '';
  const closedKey = (project) => `side.closed.${project}`;

  return {
    el,
    update(now, change) {
      const next = now.ui.side.tab;
      if (next !== tab) {
        views[tab]?.leave?.();
        tab = next;
        for (const [id, view] of Object.entries(views)) view.el.hidden = id !== tab;
        change = { has: () => true, all: true, items: change.items, texts: change.texts };       // a view that was away draws everything
      }
      views[tab].update(now, change);
    },
    show() { views[tab]?.show?.(); },
    hide() { for (const view of Object.values(views)) view.hide?.(); },

    /** Escape on the page: true when the view on show has used it (pointing at a part of the preview ends first). */
    escape: () => Boolean(views[tab]?.escape?.()),
    /** The history shows what going back to before `request` would do. */
    back(request) { views.history.look(request); },

    /**
     * The page beside the talk (CODE-DESIGN.md, "Second opinion"): opens the panel with the preview by itself when the project
     * has a page, the window is wide enough and the person has not closed it in this project. Cheap to call at every change
     * of the session; it looks once after each request. The frame calls it while the panel is closed.
     */
    async offer() {
      const session = state.open?.session;
      if (!session || state.ui.side.open || innerWidth < ROOM_FOR_BOTH) return false;
      const key = `${session.project}:${session.last?.request || 0}`;
      if (offered === key) return false;
      offered = key;
      if (await store.get(closedKey(session.project), false).catch(() => false)) return false;
      const found = await act.previewFind({ project: session.project }).catch(() => null);
      if (!found?.pages?.length || state.ui.side.open || state.open?.session?.project !== session.project) return false;
      page.openSide('preview');
      return true;
    },
    /** The person opened or closed the panel by hand: remembered for this project. */
    chosen(open) {
      const project = state.open?.session?.project;
      if (!project) return;
      (open ? store.remove(closedKey(project)) : store.set(closedKey(project), true)).catch(() => {});
    },
  };
}
