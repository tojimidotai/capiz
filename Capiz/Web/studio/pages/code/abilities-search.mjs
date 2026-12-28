// Capiz › Code: the search in all conversations. A field and what Capiz found, by conversation; the arrow keys choose, Return opens the
// conversation at that request. The focus stays in the field all the time, so the results are a list box of it.

import { LIMITS, groupHits, piecesOf } from './abilities-logic.mjs';

const PAUSE = 160;                     // between the last key and the question (ms)
/** The closing sheet gives the focus back after 140 ms (kit.mjs); only then can the conversation have it. */
const CLOSED = 170;
const BEFORE = 60;                     // characters that are kept before the first found word

export function createSearch(ctx) {
  let now = null;
  return {
    open(text = '') {
      if (ctx.state.phase !== 'ready') return;
      if (now) now.ask(text); else now = openSheet(ctx, text, () => { now = null; });
    },
  };
}

function openSheet(ctx, text, gone) {
  const { h, t, fmt, kit, parts, act, page, state } = ctx;
  let turn = 0;
  let timer = 0;
  let options = [];                    // [{ el, session, request }]
  let at = -1;

  const input = h('input', { class: 'hs-code-abil-find-input', type: 'text', placeholder: t('abilitiesFindPlace'), role: 'combobox', attrs: { spellcheck: 'false', autocomplete: 'off', autocorrect: 'off', maxlength: LIMITS.findTo }, aria: { label: t('abilitiesFind'), expanded: 'false', controls: 'hsCodeFound', autocomplete: 'list' }, on: { input: () => later(), keydown: keys } });
  const busy = kit.spinner({ size: 14, label: t('abilitiesFindBusy') });
  const box = h('div', { class: 'hs-code-abil-found' });
  const count = h('span', { role: 'status' });
  const foot = h('footer', { class: 'hs-code-abil-find-foot' }, count, h('span', { text: t('abilitiesFindKeys') }));
  const sheet = kit.sheet({ title: t('abilitiesFind'), size: 'medium', body: h('div', { class: 'hs-code-pop hs-code-abil-find' }, h('label', { class: 'hs-code-abil-find-field' }, kit.icon('search', { size: 17 }), input, busy), box, foot) });
  sheet.el.classList.add('hs-code-abil-find-sheet');
  sheet.result.then(() => { clearTimeout(timer); turn += 1; gone(); });

  function keys(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Tab') { event.preventDefault(); return; }                        // there is nothing else to go to
    if (event.key === 'Enter') { event.preventDefault(); if (options[at]) open(options[at]); return; }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || !options.length || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    choose((at + step + options.length) % options.length, true);
  }
  function choose(next, show = false) {
    options[at]?.el.setAttribute('aria-selected', 'false');
    at = next;
    const el = options[at]?.el;
    el?.setAttribute('aria-selected', 'true');
    if (el) input.setAttribute('aria-activedescendant', el.id); else input.removeAttribute('aria-activedescendant');
    if (show) (at === 0 ? box.firstElementChild : el)?.scrollIntoView({ block: 'nearest' });
  }

  async function open({ session, request }) {
    sheet.close();
    await new Promise((resolve) => { setTimeout(resolve, CLOSED); });
    await page.openSession(session);
    if (request && state.open?.id === session) page.reveal(request);
  }

  // ---------- asking ----------
  /** What is on show belongs to the words before: Return opens nothing until the new answer is there. */
  function later() { clearTimeout(timer); turn += 1; choose(-1); timer = setTimeout(run, PAUSE); }
  async function run() {
    clearTimeout(timer);
    const mine = (turn += 1);
    const wanted = input.value.trim();
    const enough = wanted.length >= LIMITS.findFrom;
    busy.hidden = !enough;
    if (!enough) { draw(null, h('p', { class: 'hs-code-abil-find-hint', text: t('abilitiesFindHint') })); return; }
    try {
      const { hits, more } = await act.find({ text: wanted });
      if (mine !== turn) return;
      const groups = groupHits(state.sessions, hits, wanted);
      if (groups.length) draw({ groups, more, count: groups.reduce((sum, group) => sum + group.hits.length, 0), wanted }); else draw(null, parts.nothing({ glyph: 'search', text: t(more ? 'abilitiesFindNotAll' : 'abilitiesFindNone', { text: kit.cleanText(wanted, 60) }) }));
    } catch (error) {
      if (mine !== turn) return;
      draw(null, parts.failed(page.errorText(error), () => { input.focus(); void run(); }));
    }
    busy.hidden = true;
  }

  // ---------- drawing ----------
  const marked = (words, wanted) => piecesOf(words, wanted).map((piece) => (piece.hit ? h('mark', { text: piece.text }) : piece.text));
  /** The part of a long text around the first found word. */
  function around(words, wanted) {
    const plain = kit.cleanText(words, 1200);
    const pieces = piecesOf(plain, wanted);
    const from = pieces.length > 1 && !pieces[0].hit ? pieces[0].text.length : 0;
    return from > BEFORE ? `… ${plain.slice(from - BEFORE).replace(/^\S*\s/, '')}` : plain;
  }
  function option(session, request, ...content) {
    const el = h('div', { class: 'hs-code-abil-hit', id: `hsCodeHit${options.length}`, role: 'option', aria: { selected: 'false' } }, ...content);
    const entry = { el, session, request };
    const mine = options.push(entry) - 1;
    el.addEventListener('pointermove', () => { if (at !== mine) choose(mine); });
    el.addEventListener('mousedown', (event) => event.preventDefault());               // the focus stays in the field
    el.addEventListener('click', () => open(entry));
    return el;
  }
  function group({ session, hits }, i, wanted) {
    const project = state.projects.find((entry) => entry.id === session.project);
    return h('section', { role: 'group', aria: { labelledby: `hsCodeFound${i}` } },
      h('h3', { id: `hsCodeFound${i}` }, h('b', null, ...marked(kit.cleanText(session.name, 90) || t('nameless'), wanted)), h('span', { text: project ? kit.cleanText(project.name, 60) : '' })),
      ...(hits.length ? hits.map((hit) => option(session.id, hit.request, h('span', null, ...marked(around(hit.text, wanted), wanted)), h('time', { text: fmt.relTime(hit.at) })))
        : [option(session.id, null, h('span', { text: t('abilitiesFindName') }), h('time', { text: fmt.relTime(session.updated) }))]));
  }
  function draw(found, instead = null) {
    options = [];
    at = -1;
    box.replaceChildren(instead ?? h('div', { id: 'hsCodeFound', role: 'listbox', aria: { label: t('abilitiesFind') } }, ...found.groups.map((entry, i) => group(entry, i, found.wanted))));
    box.scrollTop = 0;
    input.setAttribute('aria-expanded', String(Boolean(found)));
    count.textContent = found?.count ? t(found.more ? 'abilitiesFindMore' : 'abilitiesFindCount', { count: found.count }) : '';
    foot.hidden = !found;
    choose(options.length ? 0 : -1);
  }
  function ask(words) {
    if (words || !input.value) input.value = String(words ?? '').slice(0, LIMITS.findTo);
    void run();
    input.focus();
    input.select();
  }
  ask(text);
  return { ask };
}
