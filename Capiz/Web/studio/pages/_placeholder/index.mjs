// Capiz: the stand-in for a page whose module is not built yet (BUILD-PLAN §4.1). The shell mounts it with
// ctx.target = the nav entry the user picked, so the header shows that page's own title and icon.

export const page = Object.freeze({ id: '_placeholder', title: 'Not built yet', icon: 'puzzle', scope: 'shared', tabs: [] });

export async function mount(root, ctx) {
  const { kit, common: c } = ctx;
  const target = ctx.target || ctx.pageInfo || { id: 'page', title: '', icon: 'puzzle' };
  const frame = kit.pageFrame({ page: target.id, title: target.title, icon: target.icon || 'puzzle', layout: 'l1' });
  // (The Agents stand-in's "Agents & Bot Mode…" button went with the Agents page, which has its own Bot Mode card.)
  const actions = [{ label: c('backToChats'), kind: 'secondary', icon: 'chats', onClick: () => ctx.router.go('chat') }];
  frame.body.append(kit.emptyState({
    icon: target.icon || 'puzzle',
    title: c('notBuiltTitle'),
    message: c('notBuiltMessage'),
    actions,
  }));
  root.append(frame.root);
  return {
    show() {},
    hide() {},
    async refresh() {},
    ready: Promise.resolve(),
    debugState: () => ({ profile: null, tab: null, loaded: true, counts: {}, selected: null, errors: [], readOnlySkipped: [], placeholder: true, target: target.id }),
    unmount() {
      frame.dispose();
      root.replaceChildren();
    },
  };
}
