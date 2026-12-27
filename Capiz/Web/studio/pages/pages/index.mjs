// Capiz › All pages: the twelve pages of Hermes as cards. A click opens the page, the pin puts it into the sidebar, and the
// switch shows all of them there. What the sidebar shows belongs to the sidebar (ctx.panel, studio/shell.mjs): this page
// draws it and asks for changes. It asks Hermes for nothing, so it stands at once and works without Hermes too.

export const page = Object.freeze({ id: 'pages', title: 'All pages', icon: 'grid', scope: 'shared', tabs: Object.freeze([]) });

// The body comes first: pages.css fills it when the page is pinned.
const ICONS = { 'pages:pin': '<path d="M6.25 2.25v4L4.5 8.75h7L9.75 6.25v-4z"/><path d="M5.25 2.25h5.5M8 8.75v5"/>' };

export async function mount(root, ctx) {
  const { kit, panel, t } = ctx;
  const { h } = kit;
  kit.registerIcons(ICONS);

  const now = h('p', { class: 'hs-pages-now', id: 'hsPagesNow' });
  const showAll = kit.toggle({ label: t('showAll'), checked: panel.get().all, onChange: (on) => panel.setAll(on), errorTitle: () => t('notSaved') });
  showAll.el.setAttribute('aria-describedby', now.id);

  /** The card of one page. draw() touches the card only if something on it changed, and never replaces a control. */
  function createCard({ id, icon }) {
    const ids = { line: `hsPages-${id}-line`, badge: `hsPages-${id}-badge` };
    const name = h('button', { class: 'hs-pages-name', aria: { describedby: `${ids.line} ${ids.badge}` }, on: { click: () => { void ctx.router.go(id); } } });
    const badge = h('div', { class: 'hs-pages-badge', id: ids.badge });
    const pin = kit.button({ icon: 'pages:pin', kind: 'plain', size: 'small', className: 'hs-pages-pin', onClick: () => { void togglePin(id, pin.el); } });
    const el = h('article', { class: 'hs-k-card hs-pages-card', dataset: { id } },
      h('span', { class: 'hs-k-row-glyph' }, kit.icon(icon, { size: 14 })),
      h('div', { class: 'hs-pages-text' }, h('h3', null, name), h('p', { id: ids.line, text: t(`line-${id}`) }), badge),
      pin.el);
    let drawn = '';
    function draw({ title, badge: data }, pinned) {
      const next = JSON.stringify([title, pinned, data?.label, data?.tone]);
      if (next === drawn) return;
      drawn = next;
      name.textContent = title;
      badge.replaceChildren(...(data?.label ? [kit.statusDot({ tone: data.tone, label: data.label })] : []));
      const action = t(pinned ? 'unpin' : 'pin', { name: title });
      pin.set({ title: action });
      pin.el.setAttribute('aria-label', action);
      pin.el.setAttribute('aria-pressed', String(pinned));
    }
    return { el, draw };
  }

  async function togglePin(id, el) {
    el.focus({ preventScroll: true }); // WebKit doesn't focus a button that is clicked with the mouse
    try {
      await panel.setPinned(id, !panel.get().pins.includes(id));
    } catch (error) {
      ctx.toast({ kind: 'error', title: t('notSaved'), detail: error?.message || '' });
    }
  }

  const pages = panel.pages();
  const cards = new Map(pages.map((entry) => [entry.id, createCard(entry)]));
  const group = (id, title, hint) => h('section', { class: 'hs-pages-group', aria: { labelledby: `hsPages-${id}` } },
    h('header', null, h('h2', { id: `hsPages-${id}`, text: title }), h('p', { text: hint })),
    h('div', { class: 'hs-pages-cards' }, pages.filter((entry) => entry.group === id).map((entry) => cards.get(entry.id).el)));

  const frame = kit.pageFrame({ page: 'pages', title: t('title'), subtitle: t('subtitle'), icon: 'grid' });
  frame.root.classList.add('hs-pages');
  frame.body.append(h('div', null,
    h('div', { class: 'hs-k-card hs-pages-show' }, h('div', null, h('b', { text: t('showAll') }), now), showAll.el),
    group('work', t('work'), t('workHint')),
    group('setup', t('setup'), t('setupHint'))));
  root.append(frame.root);

  function draw() {
    const { all, pins } = panel.get();
    frame.root.classList.toggle('is-all', all); // without the pins: they decide nothing now
    showAll.set(all);
    const counts = { count: pins.length, total: cards.size };
    if (all) now.textContent = pins.length ? t('nowAll', counts) : t('nowAllNoPins', counts);
    else now.textContent = pins.length ? t('nowPins', counts) : t('nowNoPins');
    for (const entry of panel.pages()) cards.get(entry.id).draw(entry, pins.includes(entry.id));
  }
  const offPanel = panel.onChange(draw);
  draw();

  return {
    show() {},
    hide() {},
    async refresh() {},
    ready: Promise.resolve(),
    debugState: () => ({ profile: null, tab: null, loaded: true, counts: { pages: cards.size }, selected: null, errors: [], readOnlySkipped: [], ...panel.get() }),
    unmount() {
      offPanel();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
