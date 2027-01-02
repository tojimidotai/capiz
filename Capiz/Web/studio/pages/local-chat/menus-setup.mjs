// Capiz › Chat: what is missing before the model can answer: oMLX, its key or a model. The old chats can be read all the same. And the part
// "Web search": who searches, and a key of the owner's own for the search service.
import { errorText } from './around.mjs';
import { SERVICES, servicesOf } from './talk-parts.mjs';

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

/** How the keys of the search services begin today (`ChatService.sign`). → the other service whose key this is, or ''. */
const SIGNS = { tavily: 'tvly-', firecrawl: 'fc-' };
export const otherOf = (id, key) => Object.keys(SIGNS).find((other) => other !== id && key.toLowerCase().startsWith(SIGNS[other])) ?? '';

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
function createKeyField({ kit, h, t }, { label, words, attempt, changed, take, wrong = () => '' }) {
  const field = h('input', { class: 'hs-k-input', type: 'password', attrs: { autocomplete: 'new-password', spellcheck: 'false', maxlength: 512 } });
  const labelled = kit.field({ label, help: t('menusKeyKeep'), control: field });
  const save = kit.button({ label: words, kind: 'primary', onClick: (_event, me) => {
    const key = keyOf(field.value);
    const bad = key ? wrong(key) : t('menusKeyBad');
    if (bad) { attempt.say(null); labelled.setError(bad); field.focus(); changed(); return; }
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

/** Who searches, in a few words: "Tavily, then Firecrawl", "Firecrawl" or "Free search". A key that does not work counts as none. */
export function searchWords(t, state) {
  const [first, second] = servicesOf(state).filter((one) => !one.error);
  return second ? t('menusSearchThen', { first: first.name, second: second.name }) : first?.name ?? t('menusSearchFree');
}
/** What is wrong with a key, a line for each: "Tavily: used up for now". */
export const searchTrouble = (t, state) => servicesOf(state).filter((one) => one.error).map(({ name, error }) => t(`menusSearch_${error}`, { name }));

/** The part "Web search": a line for each service with its key, and who is asked first. changed(): it has another height. done(): it can go. */
export function createSearch(parts, { changed, done }) {
  const { kit, h, t, engine, act } = parts;
  const { state } = engine;
  const attempt = createTry(parts, changed);
  let open = '';                           // the service whose field is there
  const now = h('p', { role: 'status' });
  const close = kit.button({ label: t('menusDone'), kind: 'primary', onClick: done });
  const sign = h('span', { class: 'hs-lc-menus-sign', attrs: { 'aria-hidden': 'true' } });
  const choice = kit.segmented({
    items: Object.entries(SERVICES).map(([id, title]) => ({ id, title })), value: state.prefs?.searchFirst, role: 'radiogroup', ariaLabel: t('menusSearchFirst'),
    onChange: (id) => { attempt.say(null); act.prefsSet({ searchFirst: id }).catch((error) => { attempt.say(error); draw(); }); },
  });
  const order = h('div', { class: 'hs-lc-menus-first' }, h('h3', { text: t('menusSearchFirst') }), choice.el, h('p', { class: 'hs-lc-menus-note', text: t('menusSearchOther') }));

  const rows = Object.entries(SERVICES).map(([id, name]) => {
    const says = h('span');
    const named = (words, onClick) => kit.button({ label: t(words), size: 'small', ariaLabel: `${t(words)}: ${name}`, onClick });
    const enter = () => { open = id; attempt.say(null); draw(); key.field.focus({ preventScroll: true }); };
    const [add, change] = [named('menusSearchAdd', enter), named('menusSearchChange', enter)];
    const remove = named('menusSearchRemove', (_event, me) => { void attempt.ask(me, act.searchKey({ service: id, key: null })).then((gone) => { if (gone) land(add); }); });
    const key = createKeyField(parts, {
      label: t('menusSearchField', { name }), words: t('menusSearchSave'), attempt, changed,
      wrong: (value) => { const other = otherOf(id, value); return other && t('menusSearchWrong', { name: SERVICES[other] }); },
      take: (value) => act.searchKey({ service: id, key: value }).then(() => { open = ''; land(close); }),
    });
    const back = kit.button({ label: t('menusSearchBack'), onClick: () => { open = ''; key.field.value = ''; attempt.say(null); land(state.search[id].saved ? change : add); } });
    const form = h('div', { class: 'hs-lc-menus-body' }, line(h, t('menusSearchWhere', { name, site: `${id}.${id === 'tavily' ? 'com' : 'dev'}` })), key.el, row(h, key.save, back));
    const el = h('li', { dataset: { service: id } }, h('div', { class: 'hs-lc-menus-service' }, h('b', { text: name }), says, add.el, change.el, remove.el), form);
    return { el, key, draw() {
      const { saved, error } = state.search[id];
      const text = error ? t(`menusSearchKey_${error}`) : t(saved ? 'menusSearchSaved' : `menusSearchFree_${id}`);
      if (says.textContent !== text) says.textContent = text;
      says.classList.toggle('hs-lc-menus-problem', Boolean(error));
      form.hidden = open !== id;
      add.el.hidden = saved || open === id;
      change.el.hidden = remove.el.hidden = !saved || open === id;
    } };
  });
  const el = h('div', { class: 'hs-lc-menus-setup' },
    h('header', null, sign, h('h2', { tabIndex: -1, text: t('menusSearch') })),
    h('div', { class: 'hs-lc-menus-body' }, now, h('ul', { class: 'hs-lc-menus-services' }, ...rows.map((one) => one.el)), order, attempt.problem, row(h, close)));

  /** Only what Capiz says about the keys changes: what is being typed stays. */
  function draw() {
    const all = servicesOf(state);
    const [first, second] = all.filter((one) => !one.error);
    const text = second ? t('menusSearchNowBoth', { first: first.name, second: second.name }) : first ? t('menusSearchNowOne', { name: first.name }) : t('menusSearchNowFree');
    if (now.textContent !== text) now.textContent = text;
    const picture = first ? 'ready' : 'key';
    if (el.dataset.picture !== picture) { el.dataset.picture = picture; sign.replaceChildren(kit.icon(first ? 'check' : 'globe', { size: 18 })); }
    for (const one of rows) one.draw();
    order.hidden = all.length < 2;
    close.el.hidden = Boolean(open);        // while a key is entered there is one button to press: "Save"
    choice.set(all[0]?.id ?? state.prefs?.searchFirst);
    changed();
  }
  const focus = () => { (el.querySelector('.hs-lc-menus-services button:not([hidden])') ?? close.el).focus({ preventScroll: true }); };
  /** The part one stood in is gone: whoever works with the keyboard goes on at `next`. */
  function land(next) { draw(); const at = document.activeElement; if (at === document.body || at.closest('[hidden]')) next.el.focus({ preventScroll: true }); }
  draw();
  return { el, draw, focus: () => (servicesOf(state).length ? close.el.focus({ preventScroll: true }) : focus()), stop() { attempt.stop(); for (const one of rows) one.key.field.value = ''; } };
}
