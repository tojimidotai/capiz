// Capiz › Code: the agent's questions inside the conversation (VIEWS.md). One card at a time, oldest first; the
// others wait as lines below it. The rules are in asks-logic.mjs, a card is asks-cards.mjs, forms are asks-form.mjs.
// An answer goes out only from a click or a key press on this card, and the focus is never put on a button that allows something.

import * as logic from './asks-logic.mjs';
import { createCard } from './asks-cards.mjs';
import { leave, placeOf } from './asks-leave.mjs';

/** After a tick omp asks the same list again; until then (at most this long) the card stays where it is. */
const HOLD = 1500;

export function create(ctx) {
  const { h, t, kit, act, model, page, parts, scroll, state } = ctx;
  const told = h('p', { class: 'hs-code-unseen', role: 'status' });
  const stage = h('div', { class: 'hs-code-view' });
  const others = h('div', { class: 'hs-code-ask-others', hidden: true });
  const el = h('div', { class: 'hs-code-view hs-code-ask-view', hidden: true }, stage, others, told);

  const cards = new Map();             // ask id → { card, shownAt, answered, ticked, hadFocus, place }
  const copies = new Map();            // `${project} ${request}` → { state, at }
  let session = null;
  let shown = null;                    // the entry on show
  let chosen = null;                   // the question the person picked from the lines
  let holdUntil = 0;
  let holdTimer = 0;
  let clock = 0;
  let visible = false;
  let settled = false;                 // the conversation was on screen before: what comes now arrives

  // ---------- answering ----------
  async function send(entry, payload, button = null, after = null, undo = null) {
    const { card } = entry;
    if (entry.answered) return;
    if (logic.isTooSoon(entry.shownAt, performance.now())) { undo?.(); return; }
    entry.answered = true;
    entry.ticked = logic.optionsOf(card.ask).marks.some((option) => option.value === payload.value);
    entry.hadFocus = card.el.contains(document.activeElement);
    entry.place = placeOf(card.el);                              // when the answer has arrived, its place is gone already
    const { ask } = card;
    card.busy(true, button);
    try {
      const answer = await act.answer({ session: ask.session, ask: ask.id, ...payload });
      if (answer?.sent === false) throw new Error('ask_gone');
      if (card.ask === ask) card.sent();
      if (session === ask.session) after?.();
    } catch (error) {
      if (card.ask !== ask) return;                              // the list was asked again meanwhile
      undo?.();
      const what = page.errorText(error);
      entry.answered = what.code === 'ask_gone';
      card.fail(what, { final: entry.answered });
    }
  }

  // ---------- the saved copy that belongs to the running request ----------
  function copyFor(open, project) {
    const request = model.lastRequest(open.items);
    const known = logic.knownCopy({ project, items: open.items, request });
    if (known) return known;
    if (!project) return { state: 'failed' };
    const key = `${project.id} ${request}`;
    if (!copies.has(key)) void lookForCopy(key, project.id, request);
    return copies.get(key);
  }
  async function lookForCopy(key, project, request) {
    copies.set(key, { state: 'wait' });
    let found;
    try { found = logic.copyIn((await act.restoreList({ project }))?.points, request); } catch { found = { state: 'failed' }; }
    copies.set(key, found);
    if (shown) refresh();
  }

  // ---------- drawing ----------
  function infoFor(ask) {
    const { open } = state;
    if (!open || open.id !== ask.session) return {};
    const project = state.projects.find((entry) => entry.id === open.session?.project) || null;
    return {
      helper: ask.helper ? open.live.helpers?.find((helper) => helper.id === ask.helper)?.name || '' : '',
      todos: model.todosOf(open.live),
      place: project?.place || '',
      copy: ask.kind === 'approve' ? copyFor(open, project) : null,
    };
  }
  const refresh = () => { if (shown && shown.card.ask.session === state.open?.id) shown.card.update(infoFor(shown.card.ask)); };

  function entryFor(ask) {
    let entry = cards.get(ask.id);
    const same = entry && (entry.card.ask === ask || JSON.stringify(entry.card.ask) === JSON.stringify(ask));
    if (same) return entry;
    entry = { card: null, shownAt: 0, answered: false, ticked: false, hadFocus: false, place: null };
    entry.card = createCard(ctx, ask, {
      send: (...args) => send(entry, ...args),
      look: () => {
        const project = state.open?.session?.project;
        if (!project) return;
        copies.delete(`${project} ${model.lastRequest(state.open.items)}`);
        refresh();
      },
    });
    cards.set(ask.id, entry);
    return entry;
  }

  function show(entry) {
    if (shown === entry) return;
    endHold();
    const before = shown;
    const followFocus = before?.hadFocus || (before && before.card.el.contains(document.activeElement));
    shown = entry;
    if (before?.answered && before.card.ask.session === session) leave(before.card.el, before.place, parts);
    stage.replaceChildren(...(entry ? [entry.card.el] : []));
    if (entry) {
      entry.shownAt = performance.now();
      if (settled) queueMicrotask(() => { if (shown === entry) parts.rise(entry.card.el); });          // its place is in sight only after all views have drawn
      setTimeout(() => { if (shown === entry) told.textContent = entry.card.told({ fresh: true }); }, 150);
    } else told.textContent = '';
    // The card that had the focus is gone: go on at the next question's heading, else at the conversation.
    if (followFocus && document.activeElement === document.body) (entry ? entry.card.heading : scroll.el).focus({ preventScroll: true });
    if (before) before.hadFocus = false;
  }

  function drawOthers(list) {
    others.hidden = !list.length;
    others.replaceChildren(...(list.length ? [h('p', { class: 'hs-code-caption', text: t('asksMore', { count: list.length }) })] : []), ...list.slice(0, 20).map((ask) => {
      const { card } = entryFor(ask);
      card.update(infoFor(ask));
      const line = parts.fold({ glyph: 'code:question', text: kit.cleanText(card.told(), 160), className: 'hs-code-ask-other' });
      line.title = t('asksMoreNote');
      line.addEventListener('click', () => { chosen = ask.id; draw(); shown?.card.heading.focus({ preventScroll: true }); });
      return line;
    }));
  }

  function draw() {
    const { open } = state;
    const list = open && !open.loading ? open.asks : [];          // a card needs the steps of its conversation (asks-cards.mjs, cutRow)
    if (session !== (open?.id ?? null)) { session = open?.id ?? null; chosen = null; settled = false; endHold(); show(null); }
    // Cards live as long as their question, also while the person looks at another conversation: what was typed stays.
    const alive = new Set(state.asks.map((ask) => ask.id));
    for (const [id, entry] of cards) if (!alive.has(id) && entry !== shown) cards.delete(id);

    const gone = shown && !alive.has(shown.card.ask.id);
    if (gone) {
      const next = list.find((ask) => logic.follows(shown.card.ask, ask));
      if (next && shown.answered) {                              // the same list with new ticks
        cards.delete(shown.card.ask.id);
        shown.card.adopt(next);
        shown.answered = false;
        cards.set(next.id, shown);
        endHold();
        if (shown.hadFocus && document.activeElement === document.body) shown.card.heading.focus({ preventScroll: true });
      } else if (shown.answered && shown.ticked && !list.length && model.isSteering(open?.session?.phase) && waitForNext()) {
        return;
      }
    }
    const { front, others: rest } = logic.inOrder(list, session, chosen ?? (shown && alive.has(shown.card.ask.id) ? shown.card.ask.id : null));
    if (!front) chosen = null;
    const entry = front ? entryFor(front) : null;
    if (entry) entry.card.update(infoFor(front));
    show(entry);
    drawOthers(rest);
    el.hidden = !front;
    settled = Boolean(open) && !open.loading;
    tickOn();
  }

  function waitForNext() {
    const now = performance.now();
    if (!holdUntil) { holdUntil = now + HOLD; clearTimeout(holdTimer); holdTimer = setTimeout(() => { holdUntil = -1; draw(); }, HOLD); }
    return holdUntil > now;
  }
  function endHold() { clearTimeout(holdTimer); holdTimer = 0; holdUntil = 0; }

  // ---------- the time that is left ----------
  function tickOn() {
    const need = visible && Boolean(shown?.card.ask.until);
    if (need === Boolean(clock)) return;
    clearInterval(clock);
    clock = need ? setInterval(() => shown?.card.tick(Date.now()), 1000) : 0;
  }

  return {
    el,
    /** The question on show: { el, heading, id }, or null. The frame keeps its title in sight (scroll.mjs) and leads to it. */
    get front() { return shown && !el.hidden ? { el: shown.card.el, heading: shown.card.heading, id: shown.card.ask.id } : null; },
    update(_state, change) {
      if (change.has('restore')) { for (const [key, copy] of copies) if (copy.state !== 'have') copies.delete(key); }
      if (change.has('open', 'asks')) draw();
      else if (shown && change.has('live', 'session', 'projects', 'restore', 'items')) refresh();
    },
    show() { visible = true; tickOn(); },
    hide() { visible = false; clearInterval(clock); clock = 0; if (holdTimer) { endHold(); holdUntil = -1; } },
  };
}
