// Capiz › Code: two parts of the sheet "Abilities": skills, and connected tools (MCP) with the form for a new one. Names, commands and
// addresses can come from a project that somebody else made: they are only ever text, cleaned and cut.

import { addressOf, commandFits, commandOf, goodName, isProgram, lineOf } from './abilities-logic.mjs';

const ask = (act, project) => act.abilities(project ? { project } : {});

export function createSkills(ctx) {
  const { h, t, kit, act, rows, changed } = ctx;
  const list = rows.list({ label: t('abilitiesSkills'), key: (skill) => `${skill.from} ${skill.name}`, make(skill) {
    const name = kit.cleanText(skill.name, 64);
    const good = goodName(skill.name);
    const control = rows.toggle({ label: name, on: skill.on, disabled: !good, reason: good ? '' : t('abilitiesSkillsNoSwitch'), save: async (on) => { await act.skillSet({ name: skill.name, on }); changed(); } });
    const row = rows.row({ title: name, chips: skill.from === 'project' ? [rows.fromProject()] : [], end: [control.el] });
    return { el: row.el, set(next) { row.about(kit.cleanText(next.about, 300) || t('abilitiesSkillsNoAbout')); control.set(next.on); } };
  } });
  const none = rows.nothing('skills', t('abilitiesSkillsNone'));
  const show = rows.button({ label: t('abilitiesSkillsShow'), icon: 'reveal', onClick: () => act.show({ place: 'omp' }) });
  return {
    el: h('div', null, list.el, none.el, h('section', { class: 'hs-code-abil-how' }, rows.caption(t('abilitiesSkillsAdd')), rows.note(t('abilitiesSkillsAddText')), show.el)),
    byProject: true,
    ask: (project) => ask(act, project),
    draw({ skills }) { list.set(skills); none.el.hidden = skills.length > 0; },
  };
}

export function createServers(ctx) {
  const { h, t, kit, act, rows, changed, go } = ctx;
  let trust = '';                                  // what the owner said about the things of this project
  const list = rows.list({ label: t('abilitiesServers'), key: (server) => `${server.from} ${server.name}`, make(server) {
    const name = kit.cleanText(server.name, 64);
    const row = rows.row({ title: name, mono: true, chips: server.from === 'project' ? [rows.fromProject()] : [] });
    const about = (next) => row.about(kit.cleanText(next.kind === 'program' ? lineOf(next) : next.target, 400));
    // What a project brings is switched as a whole, in the part "This project".
    if (server.from === 'project') {
      let drawn = '';
      return { el: row.el, set(next) {
        about(next);
        const now = trust === 'yes' ? (next.on ? 'abilitiesOn' : 'abilitiesOff') : trust === 'no' ? 'abilitiesServersLeft' : 'abilitiesServersDecide';
        if (now === drawn) return;
        drawn = now;
        row.end(trust === 'yes' || trust === 'no' ? h('small', { text: t(now) }) : kit.button({ label: t(now), size: 'small', onClick: () => go('project') }).el);
      } };
    }
    const control = rows.toggle({ label: name, on: server.on, save: async (on) => { await act.serverSet({ name: server.name, on }); changed(); } });
    const remove = kit.button({ kind: 'plain', size: 'small', icon: 'trash', title: t('abilitiesServersRemove', { name }), onClick: async () => {
      if (!await kit.confirm({ title: t('abilitiesServersRemoveTitle', { name }), message: t('abilitiesServersRemoveText'), confirmLabel: t('abilitiesServersRemoveGo') })) return;
      try { await act.serverRemove({ name: server.name }); changed(); } catch (error) { ctx.page.fail(error); }
    } });
    row.end(remove.el, control.el);
    return { el: row.el, set(next) { about(next); control.set(next.on); } };
  } });
  const none = rows.nothing('plug', t('abilitiesServersNone'));
  const slot = h('div', { hidden: true });
  const add = kit.button({ label: t('abilitiesServersAdd'), icon: 'plus', onClick: () => {
    const form = createForm(ctx, { done() { slot.hidden = true; slot.replaceChildren(); add.el.hidden = false; add.el.focus({ preventScroll: true }); } });
    slot.replaceChildren(form.el);
    slot.hidden = false;
    add.el.hidden = true;
    form.focus();
    form.el.scrollIntoView({ block: 'nearest' });
    ctx.parts.rise(form.el);
  } });
  return {
    el: h('div', null, list.el, none.el, add.el, slot),
    byProject: true,
    ask: (project) => ask(act, project),
    draw(answer) { trust = answer.trust ?? ''; list.set(answer.servers); none.el.hidden = answer.servers.length > 0; },
  };
}

function createForm(ctx, { done }) {
  const { h, t, kit, act, page, rows, changed } = ctx;
  let kind = 'address';
  const input = (place, mono) => { const field = kit.textInput({ placeholder: place, mono, onInput: () => look() }); field.el.setAttribute('spellcheck', 'false'); field.el.setAttribute('autocapitalize', 'off'); return field; };
  const name = input(t('abilitiesServersNamePlace'), false);
  const address = input(t('abilitiesServersAddressPlace'), true);
  const command = input(t('abilitiesServersCommandPlace'), true);
  const nameField = kit.field({ label: t('abilitiesServersName'), control: name });
  const addressField = kit.field({ label: t('abilitiesServersAddress'), help: t('abilitiesServersAddressHelp'), control: address });
  const commandField = kit.field({ label: t('abilitiesServersCommand'), help: t('abilitiesServersCommandHelp'), control: command });
  const kinds = kit.segmented({ items: ['address', 'program'].map((id) => ({ id, title: t(`abilitiesServersKind_${id}`) })), value: kind, role: 'radiogroup', ariaLabel: t('abilitiesServersKind'), onChange: (id) => { kind = id; look(); el.scrollIntoView({ block: 'nearest' }); } });

  function look() {
    nameField.setError('');
    addressField.setError('');
    commandField.setError('');
    addressField.el.hidden = kind !== 'address';
    commandField.el.hidden = kind !== 'program';
    addressField.setHelp(t(addressOf(address.value)?.open ? 'abilitiesServersAddressOpen' : 'abilitiesServersAddressHelp'));
  }
  /** What was typed as { target, args? }, or null after its field said what is missing. */
  function typed() {
    if (kind === 'address') {
      const found = addressOf(address.value);
      if (found) return { target: found.target };
      addressField.setError(t('abilitiesServersAddressBad'));
      address.focus();
      return null;
    }
    const found = commandOf(command.value);
    const wrong = !found ? 'Bad' : !commandFits(found) ? 'Long' : !isProgram(found.target) ? 'Odd' : '';
    if (!wrong) return found.args.length ? found : { target: found.target };
    commandField.setError(t(`abilitiesServersCommand${wrong}`));
    command.focus();
    return null;
  }
  const connect = kit.button({ label: t('abilitiesServersConnect'), kind: 'primary', onClick: async () => {
    look();
    const wanted = name.value.trim();
    if (!goodName(wanted)) { nameField.setError(t('abilitiesServersNameBad')); name.focus(); return; }
    const target = typed();
    if (!target) return;
    connect.set({ busy: true });
    try { await act.serverAdd({ name: wanted, kind, ...target }); done(); changed(); } catch (error) {
      if (error?.message === 'name_taken') { nameField.setError(page.errorText(error).text); name.focus(); } else page.fail(error);
    } finally { connect.set({ busy: false }); }
  } });
  look();
  const el = h('section', { class: 'hs-code-abil-form', aria: { label: t('abilitiesServersFormTitle') }, on: { keydown: (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.target.tagName !== 'INPUT') return;
    event.preventDefault();
    connect.el.focus();                                              // Return in a field is no click, and this needs one
  } } }, rows.caption(t('abilitiesServersFormTitle')), h('p', { class: 'hs-code-abil-honest' }, kit.icon('info', { size: 14 }), h('span', { text: t('abilitiesServersHonest') })),
  nameField.el, kinds.el, addressField.el, commandField.el, h('div', { class: 'hs-code-actions' }, connect.el, kit.button({ label: t('abilitiesServersCancel'), onClick: done }).el));
  return { el, focus: () => name.focus() };
}
