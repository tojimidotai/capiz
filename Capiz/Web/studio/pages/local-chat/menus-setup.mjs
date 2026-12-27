// Capiz › Chat: what is missing before the model can answer: oMLX, its key or a model. The old chats can be read all the same.
import { errorText } from './around.mjs';

/** Which picture the card shows: looking, missing, other, off, key, empty or ready. */
export function pictureOf(omlx) {
  if (!omlx || ['searching', 'unknown'].includes(omlx.state) || (omlx.state === 'loading' && !omlx.models?.length)) return 'looking';
  if (omlx.state === 'needs-key' || omlx.state === 'bad-key') return 'key';
  if (omlx.state === 'missing') return omlx.error === 'omlx_other' ? 'other' : 'missing';
  if (omlx.state === 'off') return 'off';
  return omlx.models?.length ? 'ready' : 'empty';
}
/** A key as the field gives it, or '' if it can't be one. */
export const keyOf = (text) => { const key = text.trim(); return /^[!-~]{1,512}$/.test(key) ? key : ''; };

/** changed(): the card has another height. done(): it can go. */
export function createSetup({ kit, h, t, engine, act }, { changed, done }) {
  const { state } = engine;
  const title = h('h2', { tabIndex: -1 });
  const body = h('div', { class: 'hs-lc-menus-body' });
  const sign = h('span', { class: 'hs-lc-menus-sign', attrs: { 'aria-hidden': 'true' } });
  const el = h('div', { class: 'hs-lc-menus-setup' }, h('header', null, sign, title), body);
  let drawn = '';
  let over = false;
  let awaited = false;                     // oMLX was opened from here: look again as soon as Capiz is in front

  const line = (text) => h('p', { text });
  const row = (...buttons) => h('div', { class: 'hs-lc-menus-buttons' }, ...buttons.map((button) => button.el));
  const problem = h('p', { class: 'hs-lc-menus-problem', role: 'alert', hidden: true });
  const say = (error) => { problem.textContent = error ? errorText(t, error) : ''; problem.hidden = !error; changed(); };
  /** The command goes out in the click itself. */
  function ask(button, promise) {
    say(null);
    button.setBusy(true);
    return promise.then(() => { if (!over) button.setBusy(false); return true; }, (error) => { if (!over) { button.setBusy(false); say(error); } return false; });
  }
  const again = (kind) => kit.button({ label: t('button_omlx_missing'), kind, onClick: (_event, me) => void ask(me, act.omlxFind()) });
  const start = (kind) => kit.button({ label: t('button_omlx_off'), kind, onClick: (_event, me) => {
    void ask(me, act.omlxOpen().then(({ opened }) => { if (!opened) throw new Error('omlx_missing'); awaited = true; }));
  } });
  const focus = () => { if (!awaited || over) return; awaited = false; act.omlxFind().catch(() => {}); };
  addEventListener('focus', focus);

  function keyForm() {
    const field = h('input', { class: 'hs-k-input', type: 'password', attrs: { autocomplete: 'new-password', spellcheck: 'false', maxlength: 512 } });
    const labelled = kit.field({ label: t('menusKey'), help: t('menusKeyKeep'), control: field });
    const save = kit.button({ label: t('menusKeySave'), kind: 'primary', onClick: (_event, me) => {
      const key = keyOf(field.value);
      if (!key) { say(null); labelled.setError(t('menusKeyBad')); field.focus(); changed(); return; }
      field.value = '';
      void ask(me, act.keySet({ key }));
    } });
    field.addEventListener('input', () => { labelled.setError(''); });
    // Return is no click, and only a click may save a key.
    field.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); save.el.focus(); } });
    return [
      state.omlx.state === 'bad-key' ? h('p', { class: 'hs-lc-menus-problem', role: 'alert', text: t('error_bad_key') }) : line(t('menusKeyText')),
      h('ol', { aria: { label: t('menusKeyFind') } }, ...[1, 2, 3].map((n) => h('li', { text: t(`menusKeyFind${n}`) }))),
      labelled.el, row(save, start('secondary')),
    ];
  }
  const PICTURES = {
    looking: () => ['search', [line(t('menusLooking'))]],
    missing: () => ['plug', [line(t('menusMissing')), row(again('primary'), start('secondary'))]],
    other: () => ['shield', [line(t('error_omlx_other')), row(start('primary'), again('secondary'))]],
    off: () => ['plug', [line(t('menusOff')), row(start('primary'), again('secondary'))]],
    key: () => ['key', keyForm()],
    empty: () => ['local-models', [line(t('menusEmpty')), row(start('primary'), again('secondary'))]],
    ready: () => ['check', [line(t('menusSetReady')), row(kit.button({ label: t('menusDone'), kind: 'primary', onClick: done }))]],
  };

  function draw() {
    if (state.omlx?.own || state.omlx?.other) { done(); return; }
    const picture = pictureOf(state.omlx);
    const look = JSON.stringify([picture, state.omlx?.state]);
    if (look === drawn) return;
    const inside = el.contains(document.activeElement);
    drawn = look;
    const [icon, nodes] = PICTURES[picture]();
    el.dataset.picture = picture;
    title.textContent = t(`menusTitle_${picture}`);
    sign.replaceChildren(picture === 'looking' ? kit.spinner({ size: 16 }) : kit.icon(icon, { size: 18 }));
    problem.hidden = true;
    body.replaceChildren(...nodes, problem);
    if (inside && !el.contains(document.activeElement)) title.focus({ preventScroll: true });
    changed();
  }
  draw();
  return {
    el,
    draw,
    focus() { (body.querySelector('input') ?? title).focus({ preventScroll: true }); },
    stop() { over = true; removeEventListener('focus', focus); for (const field of body.querySelectorAll('input')) field.value = ''; },
  };
}
