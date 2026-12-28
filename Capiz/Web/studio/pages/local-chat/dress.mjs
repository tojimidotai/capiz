// Capiz › Chat: theme and colours of the main window, for a page that has no settings of its own: the small window and the owner's phone.
import { installContrastTuner } from '../../contrast.mjs';

/** Returns dress(look). They are only values of variables, and only names that begin with "--". `keeps`: names that this page decides itself. */
export function createDress({ host, root = document.documentElement, keeps = [] }) {
  let worn = [];
  const contrast = installContrastTuner({ host });
  return function dress(look) {
    if (!look) return;
    root.dataset.hermesTheme = look.theme;
    root.dataset.hermesMode = look.mode;
    root.dataset.hermesEffectiveMode = look.effective;
    const names = Object.keys(look.vars ?? {}).filter((name) => name.startsWith('--') && !keeps.includes(name));
    for (const name of worn) if (!names.includes(name)) root.style.removeProperty(name);
    for (const name of names) root.style.setProperty(name, look.vars[name]);
    worn = names;
    contrast.run({ force: true });
  };
}
