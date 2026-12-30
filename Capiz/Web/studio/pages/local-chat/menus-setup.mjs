// Capiz › Chat: what is missing before the model can answer: oMLX, its key or a model. The old chats can be read all the same. And the part
// "Web search": who searches, and a key of the owner's own for the search service.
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

const line = (h, text) => h('p', { text });
const row = (h, ...buttons) => h('div', { class: 'hs-lc-menus-buttons' }, ...buttons.map((button) => button.el));
/** Buttons that wait for Capiz, and the line that says what went wrong. */
function createTry({ h, t }, changed) {
  let over = false;
  const problem = h('p', { class: 'hs-lc-menus-problem', role: 'alert', hidden: true });
  const say = (error) => { problem.textContent = error ? errorText(t, error) : ''; problem.hidden = !error; changed(); };
  return {
    problem,
    say,
    /** The command goes out in the click itself. */
    ask(button, promise) {
      say(null);
      button.setBusy(true);
      return promise.then(() => { if (!over) button.setBusy(false); return true; }, (error) => { if (!over) { button.setBusy(false); say(error); } return false; });
    },
    stop() { over = true; },
  };
}
/** The field for a key and the button that takes it. The field is empty again before anything else happens: a key is never shown twice. */
function createKeyField({ kit, h, t }, { label, words, attempt, changed, take }) {
  const field = h('input', { class: 'hs-k-input', type: 'password', attrs: { autocomplete: 'new-password', spellcheck: 'false', maxlength: 512 } });
  const labelled = kit.field({ label, help: t('menusKeyKeep'), control: field });
  const save = kit.button({ label: words, kind: 'primary', onClick: (_event, me) => {
    const key = keyOf(field.value);
    if (!key) { attempt.say(null); labelled.setError(t('menusKeyBad')); field.focus(); changed(); return; }
    field.value = '';
    void attempt.ask(me, take(key));
  } });
  field.addEventListener('input', () => { labelled.setError(''); });
  // Return is no click, and only a click may save a key.
  field.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); save.el.focus(); } });
  return { el: labelled.el, field, save };
}

/** changed(): the card has another height. done(): it can go. */
export function createSetup(parts, { changed, done }) {
  const { kit, h, t, engine, act } = parts;
  const { state } = engine;
  const title = h('h2', { tabIndex: -1 });
  const body = h('div', { class: 'hs-lc-menus-body' });
  const sign = h('span', { class: 'hs-lc-menus-sign', attrs: { 'aria-hidden': 'true' } });
  const el = h('div', { class: 'hs-lc-menus-setup' }, h('header', null, sign, title), body);
  let drawn = '';
  let over = false;
  const attempt = createTry(parts, changed);
  const { problem, ask } = attempt;
  let awaited = false;                     // oMLX was opened from here: look again as soon as Capiz is in front

  const again = (kind) => kit.button({ label: t('button_omlx_missing'), kind, onClick: (_event, me) => void ask(me, act.omlxFind()) });
  const start = (kind) => kit.button({ label: t('button_omlx_off'), kind, onClick: (_event, me) => {
    void ask(me, act.omlxOpen().then(({ opened }) => { if (!opened) throw new Error('omlx_missing'); awaited = true; }));
  } });
  const focus = () => { if (!awaited || over) return; awaited = false; act.omlxFind().catch(() => {}); };
  addEventListener('focus', focus);

  function keyForm() {
    const key = createKeyField(parts, { label: t('menusKey'), words: t('menusKeySave'), attempt, changed, take: (value) => act.keySet({ key: value }) });
    return [
      state.omlx.state === 'bad-key' ? h('p', { class: 'hs-lc-menus-problem', role: 'alert', text: t('error_bad_key') }) : line(h, t('menusKeyText')),
      h('ol', { aria: { label: t('menusKeyFind') } }, ...[1, 2, 3].map((n) => h('li', { text: t(`menusKeyFind${n}`) }))),
      key.el, row(h, key.save, start('secondary')),
    ];
  }
  const PICTURES = {
    looking: () => ['search', [line(h, t('menusLooking'))]],
    missing: () => ['plug', [line(h, t('menusMissing')), row(h, again('primary'), start('secondary'))]],
    other: () => ['shield', [line(h, t('error_omlx_other')), row(h, start('primary'), again('secondary'))]],
    off: () => ['plug', [line(h, t('menusOff')), row(h, start('primary'), again('secondary'))]],
    key: () => ['key', keyForm()],
    empty: () => ['local-models', [line(h, t('menusEmpty')), row(h, start('primary'), again('secondary'))]],
    ready: () => ['check', [line(h, t('menusSetReady')), row(h, kit.button({ label: t('menusDone'), kind: 'primary', onClick: done }))]],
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
    stop() { over = true; attempt.stop(); removeEventListener('focus', focus); for (const field of body.querySelectorAll('input')) field.value = ''; },
  };
}

/** What the search service says in a few words, for a line of the menu: free search, Tavily, or what is wrong with the key. */
export const searchWords = (t, { saved, error }) => t(error ? `menusSearch_${error}` : saved ? 'menusSearchTavily' : 'menusSearchFree');

/** The part "Web search". changed(): it has another height. done(): it can go. With a saved key it says so and shows no field: an empty one looks as if
    nothing was saved. */
export function createSearch(parts, { changed, done }) {
  const { kit, h, t, engine, act } = parts;
  const { state } = engine;
  const attempt = createTry(parts, changed);
  let another = false; // The owner wants to enter another key.
  const now = h('p', { role: 'status' });
  const key = createKeyField(parts, { label: t('menusSearchField'), words: t('menusSearchSave'), attempt, changed, take: (value) => act.searchKey({ key: value }).then(() => { another = false; land(); }) });
  const close = kit.button({ label: t('menusDone'), kind: 'primary', onClick: done });
  const other = kit.button({ label: t('menusSearchOther'), onClick: () => { another = true; draw(); key.field.focus({ preventScroll: true }); } });
  const remove = kit.button({ label: t('menusSearchRemove'), onClick: (_event, me) => { void attempt.ask(me, act.searchKey({ key: null })).then((done) => { if (done) land(); }); } });
  const where = line(h, t('menusSearchWhere'));
  const sign = h('span', { class: 'hs-lc-menus-sign', attrs: { 'aria-hidden': 'true' } });
  const el = h('div', { class: 'hs-lc-menus-setup' },
    h('header', null, sign, h('h2', { tabIndex: -1, text: t('menusSearch') })),
    h('div', { class: 'hs-lc-menus-body' }, now, where, key.el, row(h, close, key.save, other, remove), attempt.problem));
  /** Only what Capiz says about the key changes: what is being typed stays. */
  function draw() {
    const { saved, error } = state.search;
    const good = saved && !error, form = !good || another, picture = form ? 'key' : 'ready';
    const text = error ? t(`error_${error}`) : t(saved ? 'menusSearchNowTavily' : 'menusSearchNowFree');
    if (now.textContent !== text) now.textContent = text;
    now.classList.toggle('hs-lc-menus-problem', Boolean(error));
    if (el.dataset.picture !== picture) { el.dataset.picture = picture; sign.replaceChildren(kit.icon(form ? 'globe' : 'check', { size: 18 })); }
    where.hidden = key.el.hidden = key.save.el.hidden = !form;
    close.el.hidden = other.el.hidden = form;
    remove.el.hidden = !saved;
    changed();
  }
  const focus = () => (key.el.hidden ? close.el : key.field).focus({ preventScroll: true });
  /** The part one stood in is gone: whoever works with the keyboard goes on in the one that came. */
  function land() { draw(); if (document.activeElement === document.body || document.activeElement.closest('[hidden]')) focus(); }
  draw();
  return { el, draw, focus, stop() { attempt.stop(); key.field.value = ''; } };
}
