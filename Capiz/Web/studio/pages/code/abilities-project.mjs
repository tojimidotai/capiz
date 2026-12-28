// Capiz › Code: two parts of the sheet "Abilities": what the folder of a project brings along that acts by itself, with the owner's
// answer to it, and the servers that the agent started. "Use them" needs a real click and never has the focus by itself.

const KIND_ICONS = { settings: 'settings', programs: 'terminal', servers: 'plug' };
const LOOKS = { ask: ['shield', 'is-warn'], yes: ['check', 'is-ok'], no: ['slash-circle', ''] };

export function createProject(ctx) {
  const { h, t, kit, act, parts, rows, changed } = ctx;
  const { icon } = kit;
  const el = h('div');
  let drawn = '';

  function draw({ trust, brings }, project) {
    const picture = JSON.stringify([trust, brings, project.id]);
    if (picture === drawn) return;
    const answered = drawn && el.contains(document.activeElement);
    drawn = picture;
    if (!trust || !brings?.length) { el.replaceChildren(rows.nothing('folder', t('abilitiesProjectNone')).el); return; }
    const say = (use, label) => rows.button({ label, size: 'regular', onClick: async () => { await act.projectTrust({ project: project.id, use }); changed(); ctx.again(); } }).el;
    const [glyph, tone] = LOOKS[trust];
    const sign = h('span', { class: ['hs-code-abil-sign', tone] }, icon(glyph, { size: 20 }));
    const title = h('h4', { tabIndex: -1, text: t(`abilitiesProject_${trust}`) });
    el.replaceChildren(
      h('section', { class: 'hs-code-abil-answer' }, sign, h('div', null, title, rows.note(t(`abilitiesProjectText_${trust}`))),
        h('div', { class: 'hs-code-actions' }, trust === 'no' ? null : say(false, t('abilitiesProjectLeave')), trust === 'yes' ? null : say(true, t('abilitiesProjectUse')))),
      rows.list({ label: t('abilitiesProject'), rows: brings.map(({ kind, names }) => h('li', { class: 'hs-code-abil-row is-top' }, icon(KIND_ICONS[kind] ?? 'file', { size: 15 }),
        h('div', { class: 'hs-code-abil-words' }, h('b', { text: t(`abilitiesProjectKind_${kind}`) }), h('small', { text: t(`abilitiesProjectAbout_${kind}`) }),
          h('p', { class: 'hs-code-abil-names' }, ...names.map((name) => h('code', { text: kit.cleanText(name, 160), title: kit.cleanText(name, 160) })))))) }).el);
    if (answered) { title.focus({ preventScroll: true }); parts.stamp(sign); }
  }
  return { el, byProject: true, alone: true, ask: (project) => act.abilities({ project }), draw };
}

const STATES = { starting: ['accent', true], running: ['ok', false], failed: ['danger', false] };

export function createRunning(ctx) {
  const { h, t, fmt, kit, act, parts, page, state, rows } = ctx;
  const list = rows.list({ label: t('abilitiesRunning'), key: (service) => JSON.stringify([service.folder, service.name]), make(service) {
    const name = kit.cleanText(service.name, 64);
    const place = state.projects.find((project) => project.id === service.project)?.name ?? service.folder;
    const status = parts.status();
    const stop = rows.button({ label: t('abilitiesRunningStop'), onClick: async () => {
      const { stopped } = await act.servicesStop({ name: service.name, folder: service.folder });
      if (!stopped) page.say(t('abilitiesRunningStays', { name }), { kind: 'error' });
      ctx.again();
    } });
    stop.el.setAttribute('aria-label', t('abilitiesRunningStopName', { name }));
    const row = rows.row({ title: name, about: kit.cleanText(place, 200), end: [status.el, stop.el] });
    return { el: row.el, set(next) {
      const [tone, live] = STATES[next.state] ?? STATES.running;
      const since = next.state === 'running' && next.since ? t('abilitiesRunningSince', { when: fmt.dateTime(next.since, { style: Date.now() - next.since < 43_200_000 ? 'time' : 'short' }) }) : '';
      status.set({ text: [t(`abilitiesRunning_${next.state}`), since].filter(Boolean).join(' '), tone, live });
      stop.el.hidden = next.state === 'failed';
    } };
  } });
  const none = rows.nothing('server', t('abilitiesRunningNone'));
  let later = 0;
  return {
    el: h('div', null, list.el, none.el),
    ask: () => act.services({}),
    draw({ services }) {
      list.set(services);
      none.el.hidden = services.length > 0;
      clearTimeout(later);                                               // nobody tells when a server has started
      if (services.some((service) => service.state === 'starting')) later = setTimeout(() => { if (list.el.isConnected) ctx.again(); }, 3000);
    },
  };
}
