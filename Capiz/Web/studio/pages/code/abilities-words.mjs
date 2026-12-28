// Capiz › Code: two parts of the sheet "Abilities" that are the owner's words and the agent's: "My rules" (a text for all projects, one
// for this one) and "Memory" (a switch, and what the agent wrote down about this project).

import { LIMITS } from './abilities-logic.mjs';

/** drafts: what was typed and not saved, by project ('' for all). The sheet can close and open again without losing it. */
export function createRules(ctx) {
  const { h, t, act } = ctx;
  const all = createField(ctx, { label: t('abilitiesRulesAll'), place: t('abilitiesRulesAllPlace') });
  const here = createField(ctx, { label: t('abilitiesProject'), place: t('abilitiesRulesHerePlace') });
  return {
    el: h('div', null, all.el, here.el),
    byProject: true,
    ask: (project) => Promise.all([act.rules({}), project ? act.rules({ project }) : null]),
    draw([common, own], project) {
      all.draw(common, '');
      here.el.hidden = !own;
      if (own) here.draw(own, project.id, t('abilitiesRulesHere', { name: project.name }));
    },
  };
}

function createField({ h, t, fmt, kit, act, parts, page, changed, drafts }, { label, place }) {
  let id = null;                       // the project, '' for all
  let saved = '';
  const input = kit.textInput({ multiline: true, rows: 5, placeholder: place, onInput: () => { if (input.value === saved) drafts.delete(id); else drafts.set(id, input.value); look(); } });
  const field = kit.field({ label, control: input });
  const name = field.el.querySelector('.hs-k-field-label');
  const told = h('span', { role: 'status' });
  const count = h('span');
  const where = h('small', { class: 'hs-code-abil-place' });
  const save = kit.button({ label: t('abilitiesRulesSave'), kind: 'primary', size: 'small', onClick: async () => {
    const [text, project] = [input.value, id];
    save.set({ busy: true });
    try {
      const answer = await act.rulesSet({ ...(project ? { project } : {}), text });
      if (drafts.get(project) === text) drafts.delete(project);
      if (project === id) { saved = answer.text; if (!drafts.has(id)) input.set(saved); }
      changed();
      look(true);
      parts.stamp(told);
    } catch (error) { field.setError(page.errorText(error).text); } finally { save.set({ busy: false }); }
  } });
  function look(fresh = false) {
    const length = input.value.length;
    const open = drafts.has(id);
    field.setError('');
    told.textContent = open ? t('abilitiesRulesOpen') : fresh ? t('abilitiesRulesSaved') : '';
    count.textContent = t(length > LIMITS.rules ? 'abilitiesRulesTooLong' : 'abilitiesRulesCount', { count: fmt.num(length), most: fmt.num(LIMITS.rules) });
    count.classList.toggle('is-bad', length > LIMITS.rules);
    save.set({ disabled: !open || length > LIMITS.rules });
  }
  return {
    el: h('section', { class: 'hs-code-abil-rule' }, field.el, h('div', { class: 'hs-code-abil-foot' }, where, told, count, save.el)),
    draw(answer, project, title = label) {
      name.textContent = title;
      where.textContent = t('abilitiesRulesPlace', { place: kit.cleanText(answer.place, 300) });
      where.title = where.textContent;
      const same = id === project && saved === answer.text;
      id = project;
      saved = answer.text;
      if (drafts.get(id) === saved) drafts.delete(id);
      const text = drafts.get(id) ?? saved;
      if (input.value !== text) input.set(text);
      if (!same) look();
    },
  };
}

export function createMemory(ctx) {
  const { h, t, kit, act, state, rows, changed } = ctx;
  const control = rows.toggle({ label: t('abilitiesMemorySwitch'), save: async (memory) => { await act.prefsSet({ memory }); changed(); } });
  const caption = rows.caption('');
  const rests = rows.note(t('abilitiesMemoryRests'));
  const none = rows.nothing('code:brain', '');
  const list = rows.list({ label: t('abilitiesMemory'), key: (lesson) => lesson.id, make(lesson) {
    const text = kit.cleanText(lesson.text, 2000);
    const remove = rows.button({ kind: 'plain', icon: 'trash', title: t('abilitiesMemoryRemove', { text: kit.cleanText(text, 80) }), onClick: async () => {
      await act.memoryRemove({ project: ctx.project().id, id: lesson.id });
      ctx.again();
    } });
    return { el: h('li', { class: 'hs-code-abil-row' }, h('p', { class: 'hs-code-abil-words', text }), h('span', { class: 'hs-code-abil-end' }, remove.el)) };
  } });
  const here = h('section', null, caption, rests, list.el, none.el);
  let lessons = [];
  function draw() {
    const { memory = false } = state.prefs;
    control.set(memory);
    list.set(lessons);
    rests.hidden = memory || !lessons.length;
    none.el.hidden = lessons.length > 0;
    none.say(t(memory ? 'abilitiesMemoryNone' : 'abilitiesMemoryNoneOff'));
  }
  return {
    el: h('div', null, rows.list({ label: t('abilitiesMemory'), rows: [rows.row({ title: t('abilitiesMemorySwitch'), about: t('abilitiesMemoryAbout'), end: [control.el] }).el] }).el, here),
    byProject: true,
    ask: (project) => (project ? act.memory({ project }) : null),
    draw(answer, project) {
      lessons = answer?.entries ?? [];
      here.hidden = !project;
      if (project) caption.textContent = t('abilitiesMemoryHere', { name: project.name });
      draw();
    },
    news(change) { if (change.has('prefs')) draw(); },
  };
}
