// Capiz › Code: the projects on the start page. Up to six are cards with a drawn cover; of more, the last three are cards and
// the others lines below them. A click carries on with the newest conversation; everything else is in the menu "…".

import * as logic from './start-logic.mjs';
import { isBusy } from './model.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const CARDS = 6;
const CARDS_OF_MANY = 3;
const LINES = 4;
const FIND_FROM = 12;
const MOST = 400;

export function createProjects(ctx) {
  const { h, t, kit, parts, act, page, fmt, state } = ctx;
  const { icon } = kit;
  const grid = h('div', { class: 'hs-code-start-grid' });
  const lines = h('div', { class: 'hs-code-start-lines', hidden: true });
  const none = h('p', { class: 'hs-code-start-small', role: 'status', text: t('startFindNone'), hidden: true });
  const find = kit.searchField({ placeholder: t('startFind'), onInput: (text) => { wanted = text; draw(); } });
  const more = kit.button({ kind: 'plain', onClick: () => { all = !all; if (!all) { wanted = ''; find.set(''); } draw(); } });
  const el = h('div', { class: 'hs-code-start-projects' }, find.el, grid, lines, none, h('div', { class: 'hs-code-start-more-row' }, more.el));
  let all = false;
  let wanted = '';
  let drawn = '';
  const covers = new Map();

  function cover(id) {
    if (covers.has(id)) return covers.get(id);
    const map = logic.coverOf(id);
    const drawing = document.createElementNS(SVG, 'svg');
    for (const [name, value] of [['viewBox', `0 0 ${map.width} ${map.height}`], ['preserveAspectRatio', 'xMidYMid slice'], ['aria-hidden', 'true']]) drawing.setAttribute(name, value);
    map.lines.forEach((d, i) => {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', i === 5 ? 'is-lit' : i > 5 ? 'is-high' : '');
      drawing.append(path);
    });
    const node = h('div', { class: 'hs-code-start-cover', attrs: { 'aria-hidden': 'true' } });
    node.append(drawing);
    covers.set(id, node);
    return node;
  }

  function open({ project, next }) {
    if (next) { void page.openSession(next.id); return; }
    page.pickProject(project.id);
    page.compose({ text: '', append: true });
  }
  const name = (session) => kit.cleanText(session.name, 60) || t('nameless');
  function menu(card) {
    const { project, sessions } = card;
    return [
      { id: 'new', title: t('startMenuNew'), enabled: !project.missing, onSelect: () => { page.pickProject(project.id); page.compose({ text: '', append: true }); } },
      ...(sessions.length ? [{ separator: true }, { header: true, id: 'talks', title: t('startMenuTalks') }, ...sessions.slice(0, 12).map((session) => ({
        id: `s:${session.id}`, title: name(session), subtitle: session.asks ? t('startWaiting') : isBusy(session.phase) ? t('startWorking') : fmt.relTime(session.updated), onSelect: () => page.openSession(session.id),
      }))] : []),
      { separator: true },
      { id: 'finder', title: t('startMenuFinder'), enabled: !project.missing, onSelect: () => act.show({ project: project.id }).catch(page.fail) },
      { id: 'remove', title: t('startMenuRemove'), onSelect: () => act.projectRemove({ project: project.id }).catch(page.fail) },
    ];
  }

  function item(card, big) {
    const { project, next, mark } = card;
    const title = kit.cleanText(project.name, 80);
    const told = mark === 'waiting' ? { text: t('startWaiting'), tone: 'warn' } : mark === 'working' ? { text: t('startWorking'), tone: 'accent', live: true } : mark === 'new' ? { text: t('startNew'), tone: 'ok' } : null;
    const picked = state.ui.project === project.id;
    const place = project.missing ? h('span', { class: 'is-warn', text: t('startGone') }) : h('span', { text: project.place, title: project.place });
    const button = h('button', { class: 'hs-code-start-open', title: next ? t('startOpen', { name: name(next) }) : t('startOpenNew'), on: { click: () => open(card) } },
      h('b', { text: title }), h('time', { text: next || project.sessions ? fmt.relTime(project.updated) : '' }), place,
      project.copies === 'none' && !project.missing ? h('small', { text: t('startNoCopies') }) : null,
      picked ? h('span', { class: 'hs-code-unseen', text: t('startPicked') }) : null);
    const options = h('button', { class: 'hs-code-start-options', title: t('startMore', { name: title }), aria: { label: t('startMore', { name: title }), haspopup: 'menu' }, on: { click: (event) => void kit.showMenu(menu(card), event) } }, icon('more', { size: 14 }));
    const node = h('article', { class: [big ? 'hs-code-start-card' : 'hs-code-start-line', picked && 'is-picked', project.missing && 'is-missing'], dataset: { project: project.id } },
      big ? cover(project.id) : icon('folder', { size: 15 }), button, told ? h('span', { class: 'hs-code-start-mark' }, parts.status(told).el) : null, options);
    kit.contextMenu(node, () => menu(card));
    return node;
  }

  function draw() {
    const cards = logic.projectCards(state.projects, state.sessions);
    const many = cards.length > CARDS;
    const found = many && all ? logic.findCards(cards, wanted) : cards;
    const top = many ? (all && wanted ? [] : found.slice(0, CARDS_OF_MANY)) : found;
    const rest = many ? found.slice(top.length, all ? MOST : CARDS_OF_MANY + LINES) : [];
    const focus = el.contains(document.activeElement) ? document.activeElement.closest('[data-project]')?.dataset.project : null;
    const onOptions = document.activeElement?.classList?.contains('hs-code-start-options');
    grid.replaceChildren(...top.map((card) => item(card, true)));
    grid.hidden = !top.length;
    lines.replaceChildren(...rest.map((card) => item(card, false)));
    lines.hidden = !rest.length;
    none.hidden = found.length > 0;
    find.el.hidden = !(many && all && cards.length > FIND_FROM);
    const hidden = cards.length - CARDS_OF_MANY - LINES;
    more.set({ label: all ? t('startShowFewer') : t('startShowAll', { count: Math.max(1, hidden) }) });
    more.el.parentElement.hidden = !(many && hidden > 0);
    if (focus) [...el.querySelectorAll('[data-project]')].find((node) => node.dataset.project === focus)?.querySelector(onOptions ? '.hs-code-start-options' : '.hs-code-start-open')?.focus({ preventScroll: true });
    for (const id of covers.keys()) if (!cards.some((card) => card.project.id === id)) covers.delete(id);
  }

  return {
    el,
    /** Draws only when a card would look different; `minute` lets the times grow old. */
    update() {
      const now = JSON.stringify([state.projects, state.ui.project, Math.floor(Date.now() / 60000), state.sessions.map((session) => [session.id, session.project, session.name, session.updated, session.asks, session.unread, isBusy(session.phase)])]);
      if (now === drawn) return;
      drawn = now;
      draw();
    },
  };
}
