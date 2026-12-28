// Capiz › Code: the sheet "Abilities": what the agent can do and what it has to keep to, in one place. On the left the list of its
// parts, on the right the one that is chosen. The parts are in abilities-tools.mjs (skills, connected tools), abilities-words.mjs (rules,
// memory), abilities-project.mjs (what the folder brings, running servers) and abilities-settings.mjs. A part is
//   { el, byProject?, alone?, ask?(projectId), draw(answer, project), news?(change) }
// byProject: it shows something of one project, so the project can be chosen. alone: without a project there is nothing in it.

import { PARTS, projectOf } from './abilities-logic.mjs';
import { createRows } from './abilities-rows.mjs';
import { createServers, createSkills } from './abilities-tools.mjs';
import { createMemory, createRules } from './abilities-words.mjs';
import { createProject, createRunning } from './abilities-project.mjs';
import { createSettings } from './abilities-settings.mjs';

const MAKE = { skills: createSkills, servers: createServers, rules: createRules, project: createProject, running: createRunning, memory: createMemory, settings: createSettings };
const ICONS = { skills: 'skills', servers: 'plug', rules: 'log', project: 'folder', running: 'server', memory: 'code:brain', settings: 'settings' };
const TITLES = { skills: 'abilitiesSkills', servers: 'abilitiesServers', rules: 'abilitiesRules', project: 'abilitiesProject', running: 'abilitiesRunning', memory: 'abilitiesMemory', settings: 'abilitiesSettings' };
/** A quick answer needs no "One moment…" before it (ms). */
const LATE = 180;

export function createAbilities(ctx) {
  const drafts = new Map();            // rules that were typed and not saved yet
  let now = null;
  return {
    /** part: one of PARTS; anything else shows the first. */
    open(part) {
      if (ctx.state.phase !== 'ready') return;
      const wanted = PARTS.includes(part) ? part : PARTS[0];
      if (now) now.go(wanted); else now = openSheet(ctx, wanted, { drafts, gone: () => { now = null; } });
    },
    update(change) { now?.update(change); },
  };
}

function openSheet(ctx, first, { drafts, gone }) {
  const { h, t, kit, parts, page, state } = ctx;
  const { icon } = kit;
  const made = new Map();
  let project = projectOf(state);
  let now = '';                        // the part on show
  let turn = 0;
  let late = 0;
  let told = false;
  let asked = '';                      // what the folder brings and what was said about it, when it was drawn last

  // ---------- the frame ----------
  const close = h('button', { class: 'hs-code-abil-close', title: t('abilitiesClose'), aria: { label: t('abilitiesClose') }, on: { click: () => sheet.close() } }, icon('close', { size: 13 }));
  const tabs = new Map(PARTS.map((id) => [id, h('button', { class: 'hs-code-abil-tab', id: `hsCodeAbil-${id}`, role: 'tab', title: t(TITLES[id]), aria: { controls: 'hsCodeAbilPane' }, on: { click: () => go(id) } },
    icon(ICONS[id], { size: 15 }), h('span', { text: t(TITLES[id]) }))]));
  const mark = h('i', { class: 'hs-code-abil-mark', role: 'img', hidden: true, aria: { label: t('abilitiesProjectAsks') } });
  tabs.get('project').append(mark);
  const counts = h('p', { class: 'hs-code-abil-counts', role: 'status' });
  const nav = h('div', { class: 'hs-code-abil-nav', role: 'tablist', aria: { orientation: 'vertical', label: t('abilitiesParts') }, on: { keydown: keys } }, ...tabs.values());
  const title = h('h3');
  const lead = h('p');
  const chooser = kit.popup({ ariaLabel: t('abilitiesFor'), icon: 'folder', countsAsFilter: false, onChange: (id) => { project = id; look(); } });
  const box = h('div', { class: 'hs-code-abil-box' });
  const pane = h('section', { class: 'hs-code-abil-pane', id: 'hsCodeAbilPane', role: 'tabpanel', tabIndex: -1 }, h('header', null, title, chooser.el, lead), box);
  const sheet = kit.sheet({ title: t('abilitiesTitle'), size: 'large', body: h('div', { class: 'hs-code-pop hs-code-abil' }, close, h('div', { class: 'hs-code-abil-frame' }, nav, counts, pane)), isDirty: () => drafts.size > 0, dirtyLabel: t('abilitiesRules'), dirtyWhere: t('pageName') });
  sheet.el.classList.add('hs-code-abil-sheet');
  sheet.result.then(() => { clearTimeout(late); turn += 1; gone(); });

  /** Up, down, Home and End go through the list, as in the Mac's own sidebars. */
  function keys(event) {
    const step = { ArrowDown: 1, ArrowUp: -1, Home: -PARTS.length, End: PARTS.length }[event.key];
    if (!step || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    go(PARTS[Math.min(PARTS.length - 1, Math.max(0, PARTS.indexOf(now) + step))]);
    tabs.get(now).focus();
  }

  // ---------- its parts ----------
  const chosen = () => { const found = state.projects.find((entry) => entry.id === project); return found ? { id: found.id, name: kit.cleanText(found.name, 80) } : null; };
  const inner = {
    ...ctx, drafts, project: chosen, go,
    rows: createRows(ctx),
    /** Something was changed that a running agent hears of only later. Said once. */
    changed() {
      if (told) return;
      told = true;
      const words = h('span', { text: t('abilitiesCounts') });
      counts.replaceChildren(icon('check', { size: 13 }), words);
      parts.rise(counts);
    },
    again: () => look({ quiet: true }),
  };
  const partOf = (id) => { if (!made.has(id)) made.set(id, MAKE[id](inner)); return made.get(id); };

  function go(id) {
    if (id === now) return;
    now = id;
    for (const [name, tab] of tabs) { tab.setAttribute('aria-selected', String(name === id)); tab.tabIndex = name === id ? 0 : -1; }
    pane.setAttribute('aria-labelledby', `hsCodeAbil-${id}`);
    title.textContent = t(TITLES[id]);
    lead.textContent = t(`${TITLES[id]}Lead`);
    drawProjects();
    look();
  }
  function drawProjects() {
    const list = state.projects;
    if (!chosen()) project = projectOf(state);
    chooser.setItems([...list].sort((a, b) => b.updated - a.updated).map((entry) => ({ id: entry.id, title: kit.cleanText(entry.name, 80), enabled: !entry.missing })));
    chooser.set(project);
    chooser.el.hidden = !partOf(now).byProject || !list.length;
    const { trust, brings } = list.find((entry) => entry.id === project) ?? {};
    mark.hidden = trust !== 'ask';
    return JSON.stringify([project, trust, brings]);
  }

  /** Asks for what the part shows and draws it. `quiet`: it is on show already, so it stays until the answer is there. */
  async function look({ quiet = false } = {}) {
    const mine = (turn += 1);
    const part = partOf(now);
    const wanted = project;
    asked = drawProjects();
    clearTimeout(late);
    if (part.alone && !wanted) { put(parts.nothing({ glyph: 'folder', text: t('abilitiesNoProject') })); return; }
    if (part.ask && !quiet) late = setTimeout(() => put(parts.waiting(t('abilitiesLoading'))), LATE);
    let answer;
    try { answer = await part.ask?.(wanted); } catch (error) {
      if (mine !== turn) return;
      clearTimeout(late);
      if (!quiet || box.firstChild !== part.el) {
        const told = page.errorText(error);
        put(parts.failed(told, told.code === 'folder_gone' ? () => { sheet.close(); page.goStart(); } : () => look()));
      }
      return;
    }
    if (mine !== turn) return;
    clearTimeout(late);
    const fresh = box.firstChild !== part.el;
    if (fresh) put(part.el);
    part.draw(answer, chosen());
    if (fresh) parts.rise(part.el);
  }
  function put(el) { box.replaceChildren(el); box.scrollTop = 0; }

  go(first);
  // The kit puts the focus into the first field; here the list on the left is the better place to begin.
  setTimeout(() => tabs.get(now).focus({ preventScroll: true }), 30);

  return {
    go,
    update(change) {
      partOf(now).news?.(change);
      if (change.has('abilities') || (change.has('projects') && drawProjects() !== asked)) look({ quiet: true });
    },
  };
}
