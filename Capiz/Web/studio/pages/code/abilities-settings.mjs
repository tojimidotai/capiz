// Capiz › Code: the part "Settings" of the sheet "Abilities": the ten things of code.prefs in plain words, each with one honest line.

import { MODES } from './model.mjs';
import { isResting, levelFor, levelsOf, modelsListed } from './composer-logic.mjs';
import { macModels } from '../../mac-models.mjs';
import { LIMITS, ROOMS } from './abilities-logic.mjs';

export function createSettings(ctx) {
  const { h, t, fmt, kit, act, state, rows, changed } = ctx;
  const save = (set) => async (value) => { await act.prefsSet(set(value)); changed(); };
  /** What a new conversation begins with changes nothing in those that are there, so it says nothing about the next request. */
  const begin = (set) => (value) => act.prefsSet(set(value));
  const models = () => modelsListed(state.omlx.models, macModels.get());
  const modelNow = () => models().find((model) => model.id === state.prefs.model) ?? null;

  const model = rows.choice({ label: t('abilitiesSetModel'), empty: t('abilitiesSetModelNone'), save: begin((id) => ({ model: id, thinking: levelFor(models().find((entry) => entry.id === id), state.prefs.thinking) })) });
  const thinking = rows.choice({ label: t('abilitiesSetThinking'), empty: t('abilitiesSetThinkingNone'), save: begin((level) => ({ thinking: level })) });
  const mode = rows.choice({ label: t('abilitiesSetMode'), items: MODES.map((id) => ({ id, title: t(`abilitiesSetMode_${id}`), subtitle: t(`abilitiesSetModeAbout_${id}`) })), save: begin((id) => ({ mode: id })) });
  const room = rows.choice({ label: t('abilitiesSetRoom'), save: save((size) => ({ contextCap: Number(size) })) });
  const helpers = rows.choice({ label: t('abilitiesSetHelpers'), items: Array.from({ length: LIMITS.helpers }, (_, i) => ({ id: String(i + 1), title: fmt.num(i + 1) })), save: save((count) => ({ helpers: Number(count) })) });
  const flags = new Map(['checksAuto', 'checkPage', 'memory', 'onlyMac', 'webSearch'].map((key) => [key, null]));
  const flag = (key, title, about) => {
    const control = rows.toggle({ label: title, save: save((on) => ({ [key]: on })) });
    flags.set(key, control);
    return rows.row({ title, about, end: [control.el] });
  };
  const line = (title, about, control) => rows.row({ title, about, end: [control.el] });
  const asking = line(t('abilitiesSetMode'), '', mode);
  const group = (title, ...lines) => h('section', null, rows.caption(title), rows.list({ label: title, rows: lines.map((entry) => entry.el) }).el);

  const el = h('div', null,
    group(t('abilitiesSettingsNew'),
      line(t('abilitiesSetModel'), t('abilitiesSetModelAbout'), model),
      line(t('abilitiesSetThinking'), t('abilitiesSetThinkingAbout'), thinking),
      asking),
    group(t('abilitiesSettingsWork'),
      line(t('abilitiesSetRoom'), t('abilitiesSetRoomAbout'), room),
      line(t('abilitiesSetHelpers'), t('abilitiesSetHelpersAbout'), helpers),
      flag('checksAuto', t('abilitiesSetChecks'), t('abilitiesSetChecksAbout')),
      flag('checkPage', t('abilitiesSetLook'), t('abilitiesSetLookAbout')),
      flag('memory', t('abilitiesMemorySwitch'), t('abilitiesSetMemoryAbout'))),
    group(t('abilitiesSettingsNet'),
      flag('onlyMac', t('abilitiesSetOnlyMac'), t('abilitiesSetOnlyMacAbout')),
      flag('webSearch', t('abilitiesSetWeb'), t('abilitiesSetWebAbout'))));

  function draw() {
    const { prefs } = state;
    model.set(prefs.model, models().map((entry) => ({ id: entry.id, title: kit.cleanText(entry.name || entry.id, 90) })));
    model.setDisabled(!models().length);
    // While Capiz's own oMLX rests nobody can say which levels a model has: the saved one stays on show.
    const rests = isResting(macModels.get()) && !state.omlx.models?.length;
    const levels = rests ? [prefs.thinking] : levelsOf(modelNow());
    thinking.set(prefs.thinking, levels.map((id) => ({ id, title: t(`abilitiesSetThinking_${id}`) })));
    thinking.setDisabled(rests || !levels.length);
    mode.set(prefs.mode);
    asking.about(t(`abilitiesSetModeAbout_${prefs.mode}`));
    const sizes = [...new Set([...ROOMS, prefs.contextCap])].sort((a, b) => a - b);
    room.set(String(prefs.contextCap), sizes.map((size) => ({ id: String(size), title: t('abilitiesSetRoomSize', { size: fmt.num(size) }) })));
    helpers.set(String(prefs.helpers));
    for (const [key, control] of flags) control.set(prefs[key] === true);
  }
  return { el, draw, news(change) { if (change.has('prefs', 'omlx')) draw(); } };
}
