// Capiz › Code: the start page (VIEWS.md): what is still missing (start-setup.mjs), the projects
// (start-projects.mjs), ideas for a new project above the composer (`foot`) and the sheet "Set-up" (start-tools.mjs).

import * as logic from './start-logic.mjs';
import { createSetup } from './start-setup.mjs';
import { createProjects } from './start-projects.mjs';
import { createTools } from './start-tools.mjs';

const IDEAS = ['List', 'Photos', 'Quiz'];

export function create(ctx) {
  const { h, t, kit, page, parts, state } = ctx;
  const setup = createSetup(ctx);
  const projects = createProjects(ctx);
  const tools = createTools(ctx);

  const title = h('h2', { class: 'hs-code-start-title' });
  const note = h('p', { class: 'hs-code-start-note' });
  const updating = parts.status({ tone: 'accent', live: true });
  const caption = h('h3', { class: 'hs-code-caption' });
  const add = kit.button({ label: t('startAdd'), icon: 'code:folder-plus', title: t('startAddTitle'), onClick: async (_event, me) => {
    me.set({ busy: true });
    try { if (await page.addProject()) page.compose({ text: '', append: true }); } finally { me.set({ busy: false }); }
  } });
  const toolsButton = kit.button({ icon: 'settings', title: t('startTools'), onClick: () => tools.open() });
  // The header with these two is only there in a conversation.
  const search = kit.button({ label: t('startSearch'), icon: 'search', kind: 'plain', title: t('startSearchTitle'), onClick: () => page.openSearch('') });
  const abilities = kit.button({ label: t('startAbilities'), icon: 'spark', kind: 'plain', title: t('startAbilitiesTitle'), onClick: () => page.openAbilities('skills') });
  const empty = h('p', { class: 'hs-code-start-empty', text: t('startEmpty') });
  toolsButton.el.classList.add('hs-code-start-gear');
  const head = h('div', { class: 'hs-code-start-row' }, caption, h('span', { class: 'hs-code-grow' }), empty, updating.el, search.el, abilities.el, toolsButton.el, add.el);
  const el = h('div', { class: 'hs-code-view hs-code-start-view' }, h('div', { class: 'hs-code-start-hello' }, title, note), setup.el, head, projects.el);

  const foot = h('div', { class: 'hs-code-start-foot', role: 'group', aria: { label: t('startIdeas') } }, h('div', { class: 'hs-code-start-ideas' },
    ...IDEAS.map((name) => parts.suggest({ label: t(`startIdea${name}`), title: t(`startIdea${name}Text`), onClick: () => page.compose({ text: t(`startIdea${name}Text`) }) }))));

  return {
    el,
    foot,
    update(_state, change) {
      if (!change.has('ui', 'omp', 'omlx', 'key', 'prefs', 'projects', 'sessions', 'asks')) return;
      const update = logic.isOnlyUpdate(state.ui.setup, state.omp);
      const missing = Boolean(state.ui.setup) && !update;
      const have = state.projects.length > 0;
      const picked = state.projects.find((project) => project.id === state.ui.project) || null;
      setup.el.hidden = !missing;
      const byItself = missing && setup.update();
      title.textContent = t(missing ? 'startSetupTitle' : 'startTitle');
      note.textContent = t(byItself ? 'startSetupLead' : missing ? 'startSetupNote' : picked?.copies === 'none' ? 'startNoteNoCopies' : 'startNote');
      title.parentElement.hidden = missing && have;              // someone who knows Code only needs the card
      head.hidden = missing && !have;
      caption.textContent = t(missing ? 'startAll' : 'startCarryOn');
      caption.hidden = !have;
      for (const one of [abilities, toolsButton]) one.el.hidden = missing;
      search.el.hidden = missing || !state.sessions.length;
      add.set({ kind: have ? 'secondary' : 'primary' });
      updating.el.hidden = !update;
      const text = { looking: 'startToolsLooking', checking: 'startToolsChecking', failed: 'startOmpFailed' }[state.omp.state] || 'startOmpLoad';
      if (update) updating.set({ text: t(text), tone: state.omp.state === 'failed' ? 'warn' : 'accent', live: state.omp.state !== 'failed' });
      empty.hidden = have || missing;
      head.classList.toggle('is-first', !have && !missing);
      projects.el.hidden = !have;
      if (have) projects.update();
      tools.update();
      foot.firstChild.hidden = Boolean(picked && picked.sessions > 0);
    },
    show() {},
    hide() {},
  };
}
