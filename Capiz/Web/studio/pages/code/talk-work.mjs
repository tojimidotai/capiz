// Capiz › Code: the card of the running request: what it does right now, how far the to-do list is, the time, its helpers,
// its last thought, and behind "Details" every step. While a question is open the card is folded to one line; the question
// (asks.mjs) stands below it. Nothing here guesses: without a to-do list there is no "step 3 of 5".

import * as model from './model.mjs';
import { headlineOf, lastThought, logOf, piecesOf, recentSteps, sinceResult, todoRows, workOf } from './talk-model.mjs';
import { createLog } from './talk-log.mjs';

const HOLD = 900;                                                    // the sentence stays at least this long, so it can be read
const HELPERS = 6;
const HELPER_LOOK = { working: ['live', '', 'talkHelperWorking'], done: ['done', 'check', 'talkHelperDone'], failed: ['rest', 'warning', 'talkHelperFailed'], stopped: ['rest', 'stop', 'talkHelperStopped'] };

export function createWork(ctx) {
  const { kit, h, t, fmt, parts, act, page } = ctx;
  let open = null;                                                   // { id, session, live, … } of the engine
  let talk = null;
  let live = null;                                                   // open.live, without the old list while a new request starts
  let details = false;
  let allTodos = false;
  let allHelpers = false;
  let folded = false;
  let unfolded = false;                                              // the folded line was opened by the person

  // ---------- the parts of the card ----------
  const mark = parts.mark({ size: 52, mood: 'live' });
  const now = h('span');
  const count = h('span');
  const clock = h('span', { class: 'hs-code-talk-clock' });
  const extra = h('span');
  const detailsButton = kit.button({ label: t('talkDetails'), kind: 'plain', size: 'small', icon: 'list', className: 'hs-code-talk-quiet', onClick: () => { details = !details; draw(); } });
  const hero = h('div', { class: 'hs-code-hero' }, mark.el, h('div', null, h('h2', null, now), h('p', null, count, clock, extra)), detailsButton.el);
  const line = parts.line({});
  const log = createLog(ctx);
  const steps = h('ol', { class: 'hs-code-steps', tabIndex: -1 });
  const allButton = kit.button({ label: t('talkAllSteps'), kind: 'plain', size: 'small', className: 'hs-code-talk-all', onClick: () => { allTodos = true; drawSteps(); steps.focus({ preventScroll: true }); } });
  const helpers = h('div', { class: 'hs-code-talk-helpers' });
  const loose = h('div', { class: 'hs-code-talk-loose' });
  const noteText = h('p');
  const note = h('div', { class: 'hs-code-talk-note' }, noteText, kit.button({ label: t('talkStop'), size: 'small', icon: 'stop', onClick: stopAll }).el);
  const thoughtLine = h('span', { class: 'hs-code-talk-think-line' });
  const thinkButton = h('button', { class: 'hs-code-talk-think' }, kit.icon('code:brain', { size: 14 }), h('b', { text: t('talkThinking') }), thoughtLine, kit.icon('chevron-right', { size: 10 }));
  const thinkText = h('p', { class: 'hs-code-talk-thought' });
  const thinkMore = h('div', { class: 'hs-code-talk-think-more', tabIndex: -1 }, thinkText);
  const think = h('div', { class: 'hs-code-talk-thinking' }, thinkButton, thinkMore);
  const thinking = parts.disclose(thinkButton, thinkMore, { onChange: () => drawThought() });
  const body = h('div', { class: 'hs-code-talk-body' }, log.el, steps, allButton.el, loose, note, think);
  const card = h('article', { class: 'hs-code-card hs-code-talk-card', dataset: { tone: 'work' }, aria: { label: t('talkFolded') } }, hero, line.el, body);
  const foldText = parts.fold({ glyph: 'list', text: '', className: 'hs-code-talk-alone' });          // no check: it is not done yet
  foldText.dataset.look = 'none';
  const fold = parts.disclose(foldText, card, { onChange: (value) => { unfolded = value; if (open) draw(); } });
  // For a screen reader: only what matters, not every step.
  const spoken = h('p', { class: 'hs-code-unseen', role: 'status' });
  const el = h('div', { class: 'hs-code-view hs-code-talk-work' }, spoken, foldText, card);

  async function stopAll(event, button) {
    const { id } = open;
    button.setBusy(true);
    try {
      const { waiting = [] } = await act.stop({ session: id });
      if (waiting.length && ctx.state.open?.id === id) page.compose({ text: waiting.map((entry) => entry.text).join('\n\n'), append: true, images: waiting.flatMap((entry) => entry.images || []) });
    } catch (error) { page.fail(error); }
    button.setBusy(false);
  }

  // ---------- the sentence ----------
  let sentence = '';
  let since = 0;
  let later = 0;
  /** A new sentence comes up softly, and not faster than it can be read. */
  function say(text, { quick = false } = {}) {
    clearTimeout(later);
    if (text === sentence) return;
    const wait = quick || !sentence ? 0 : HOLD - (performance.now() - since);
    if (wait > 0) { later = setTimeout(() => say(text, { quick: true }), wait); return; }
    const moves = sentence && !parts.still && now.isConnected;
    sentence = text;
    since = performance.now();
    now.textContent = text;
    if (moves) now.animate([{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  }

  function tick(time = Date.now()) {
    if (!open) return;
    const { live } = open;
    const from = Number(live.since) || 0;
    clock.textContent = from > 0 ? fmt.duration(Math.max(0, time - from) / 1000) : '';
    if (live.retry) {
      const left = Math.ceil((Number(live.retry.at) - time) / 1000);
      extra.textContent = left > 0 ? t('talkRetryIn', { attempt: live.retry.attempt, time: fmt.duration(left) }) : t('talkRetryNow', { attempt: live.retry.attempt });
    } else extra.textContent = live.loop ? t('talkLoop') : '';
  }

  // ---------- steps ----------
  const items = [];
  function rowAt(i) {
    if (items[i]) return items[i];
    const group = h('span', { class: 'hs-code-talk-group' });
    const text = h('b');
    const small = h('small');
    const li = h('li', null, group, h('i', { class: 'hs-code-dot' }), text, small);
    items[i] = { li, group, text, small };
    return items[i];
  }
  function drawSteps() {
    const { before, after, rows } = todoRows(live, { all: allTodos });
    const own = !rows.length ? recentSteps(talk) : [];
    const list = rows.length ? [
      ...(before ? [{ state: 'done', text: t('talkBefore', { count: before }) }] : []), ...rows,
      ...(after ? [{ state: 'open', text: t('talkAfter', { count: after }) }] : []),
    ] : own.map((item) => ({
      text: kit.cleanText(item.title, 160) || t('talkStepNameless'), small: kit.cleanText(item.target, 120), code: true,
      state: item.state === 'writing' || item.state === 'running' || item.state === 'waiting' ? 'now' : item.state === 'done' ? 'done' : 'off',
    }));
    const working = live.helpers.filter((helper) => helper.state === 'working').length;
    let host = null;
    steps.hidden = !list.length || details;
    list.forEach((row, i) => {
      const at = rowAt(i);
      const look = { done: 'is-done', now: 'is-now', off: 'is-off' }[row.state] || '';
      if (at.li.className !== look) at.li.className = look;
      at.group.textContent = row.group || ''; at.group.hidden = !row.group;
      if (at.text.textContent !== row.text) at.text.textContent = row.text;
      const small = row.state === 'now' && working ? t('talkHelpers', { count: working }) : row.small || '';
      if (at.small.textContent !== small) at.small.textContent = small;
      at.small.classList.toggle('is-code', Boolean(row.code) && small === row.small);
      at.small.hidden = !small;
      if (row.state === 'now') { host = at.li; at.li.setAttribute('aria-current', 'step'); } else at.li.removeAttribute('aria-current');
      if (steps.children[i] !== at.li) steps.append(at.li);
    });
    while (steps.children.length > list.length) steps.lastElementChild.remove();
    allButton.el.hidden = steps.hidden || !(before || after);
    // The helpers stand under the step they work on; without one, below the list.
    const place = host && rows.length && !details ? host : loose;
    if (helpers.parentElement !== place) {
      const active = document.activeElement;
      place.append(helpers);
      if (helpers.contains(active)) active.focus({ preventScroll: true });
    }
    loose.hidden = place !== loose || details || !helpers.childElementCount;
  }

  // ---------- helpers ----------
  const tiles = new Map();
  const moreHelpers = kit.button({ label: '', kind: 'plain', size: 'small', onClick: () => { allHelpers = true; drawHelpers(); } });
  function makeHelper(id) {
    const face = parts.mark({ size: 26, mood: 'live' });
    const name = h('b');
    const doing = h('span');
    const field = kit.textInput({ placeholder: t('talkHelperHint') });
    const send = kit.button({ label: t('talkHelperSend'), size: 'small', onClick: tell });
    const form = h('div', { class: 'hs-code-talk-helper-say' }, field.el, send.el);
    const ask = h('button', { class: 'hs-code-talk-icon', title: t('talkHelperTell'), aria: { label: t('talkHelperTell') } }, kit.icon('steer', { size: 14 }));
    const halt = h('button', { class: 'hs-code-talk-icon', title: t('talkHelperStop'), aria: { label: t('talkHelperStop') }, on: { click: stopHelper } }, kit.icon('stop', { size: 12 }));
    const talks = parts.disclose(ask, form, { onChange: (value) => { if (value) field.focus(); } });
    const tile = { id, name, doing, state: '', el: h('div', { class: 'hs-code-talk-helper' }, face.el, h('span', { class: 'hs-code-talk-helper-text' }, name, doing), ask, halt, form) };
    async function tell() {
      const text = field.value.trim();
      if (!text) { field.focus(); return; }
      send.setBusy(true);
      try {
        const { sent } = await act.helperTell({ session: open.id, helper: id, text });
        if (sent) { field.set(''); talks.set(false); ask.focus({ preventScroll: true }); page.say(t('talkHelperTold')); } else page.say(t('talkHelperGone'));
      } catch (error) { page.fail(error); }
      send.setBusy(false);
    }
    async function stopHelper() {
      halt.disabled = true;
      try { const { sent } = await act.helperStop({ session: open.id, helper: id }); if (!sent) page.say(t('talkHelperGone')); } catch (error) { page.fail(error); }
      halt.disabled = false;
    }
    field.el.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); void tell(); }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); talks.set(false); ask.focus({ preventScroll: true }); }
    });
    tile.draw = (helper) => {
      const [mood, glyph, word] = HELPER_LOOK[helper.state] || HELPER_LOOK.working;
      if (tile.state !== helper.state) {
        tile.state = helper.state;
        face.set({ mood, glyph });
        tile.el.classList.toggle('is-off', helper.state !== 'working');
        ask.hidden = halt.hidden = helper.state !== 'working';
        if (helper.state !== 'working') talks.set(false);
      }
      name.textContent = kit.cleanText(helper.name, 120) || t('talkHelperNameless');
      name.title = name.textContent;
      doing.textContent = helper.state === 'working' ? kit.cleanText(helper.note, 160) || t(word) : t(word);
      doing.title = doing.textContent;
      field.el.setAttribute('aria-label', t('talkHelperField', { name: name.textContent }));
    };
    return tile;
  }
  function drawHelpers() {
    const all = live.helpers;
    // The working ones first; the engine's order stays otherwise.
    const sorted = [...all.filter((helper) => helper.state === 'working'), ...all.filter((helper) => helper.state !== 'working')];
    const shown = allHelpers ? sorted : sorted.slice(0, HELPERS);
    const keep = new Set(shown.map((helper) => helper.id));
    for (const [id, tile] of tiles) if (!keep.has(id)) { tile.el.remove(); tiles.delete(id); }
    shown.forEach((helper, i) => {
      if (!tiles.has(helper.id)) tiles.set(helper.id, makeHelper(helper.id));
      const tile = tiles.get(helper.id);
      tile.draw(helper);
      if (helpers.children[i] !== tile.el && !tile.el.contains(document.activeElement)) helpers.insertBefore(tile.el, helpers.children[i] || null);
    });
    moreHelpers.el.remove();
    if (all.length > shown.length) { moreHelpers.setLabel(t('talkHelpersAll', { count: all.length - shown.length })); helpers.append(moreHelpers.el); }
    helpers.hidden = !shown.length;
  }

  // ---------- thinking ----------
  let thought = null;
  function drawThought() {
    think.hidden = !thought || details;
    if (!thought) { thinkText.textContent = ''; return; }
    if (thinking.open) {
      thoughtLine.textContent = '';
      const low = thinkMore.scrollHeight - thinkMore.scrollTop - thinkMore.clientHeight < 24;
      if (thinkText.textContent !== thought.text) thinkText.textContent = thought.text;
      if (low && !thought.done) thinkMore.scrollTop = thinkMore.scrollHeight;
    } else {
      const text = lastThought(thought.text);
      if (thoughtLine.textContent !== text) thoughtLine.textContent = text;
    }
  }

  // ---------- drawing ----------
  let told = '';
  function draw() {
    const { session } = open;
    // The to-do list and the helpers of the request before are not news about this one.
    live = session.phase === 'starting' || session.phase === 'saving' ? { ...open.live, todos: [], helpers: [] } : open.live;
    const head = headlineOf(open, talk);
    const todos = model.todosOf(live);
    const work = workOf({ items: sinceResult(talk) });
    const stopping = session.phase === 'stopping';
    say(head.text ? kit.cleanText(head.text, 160) || t(head.key) : t(head.key), { quick: stopping });
    mark.set({ mood: head.mood });
    const at = Math.min(todos.total, todos.done + 1);
    const done = todos.total > 0 && todos.done === todos.total;
    const number = Math.max(Number(live.steps) || 0, work.steps);
    count.textContent = done ? t('talkStepsDone', { done: todos.done, total: todos.total }) : todos.total ? t('talkStepOf', { now: at, total: todos.total }) : number ? t('talkSteps', { count: number }) : '';
    tick();
    line.set({ ...piecesOf(todos), mood: stopping ? 'rest' : 'live' });
    const entries = logOf({ items: sinceResult(talk) }, work.answer);
    if (!entries.length) details = false;
    detailsButton.el.hidden = !entries.length;
    detailsButton.set({ label: t(details ? 'talkPlanSteps' : 'talkDetails'), title: t(details ? 'talkPlanStepsHint' : 'talkDetailsHint'), icon: details ? 'code:checklist' : 'list' });
    detailsButton.el.setAttribute('aria-pressed', String(details));
    log.el.hidden = !details;
    if (details) log.draw(entries, open.id);
    drawHelpers();
    drawSteps();
    thought = work.thought;
    drawThought();
    note.hidden = !(session.background && session.phase === 'working') || details;
    noteText.textContent = t('talkBackgroundNote');
    // Nothing below the line: no empty strip either.
    body.hidden = [...body.children].every((child) => child.hidden);

    foldText.hidden = !folded;
    fold.set(!folded || unfolded);
    card.classList.toggle('is-folded', folded);
    if (folded) {
      const finished = live.helpers.filter((helper) => helper.state === 'done').length;
      const words = [todos.total ? t('talkStepsDone', { done: todos.done, total: todos.total }) : number ? t('talkSteps', { count: number }) : t('talkFolded'), finished ? t('talkHelpersDone', { count: finished }) : ''];
      foldText.querySelector('b').textContent = words.filter(Boolean).join(' · ');
    }
    const next = [t(model.statusOf(open).key).replace(/…$/, ''), !folded && todos.total && todos.now ? `${count.textContent}: ${kit.cleanText(todos.now.text, 120)}` : ''].filter(Boolean).join('. ');
    if (next !== told) { told = next; spoken.textContent = next; }
  }

  return {
    el,
    /** talk: the running request, or null when its first item is not there yet. */
    update(next, nextTalk) {
      if (open?.id !== next.id || talk?.key !== nextTalk?.key) {
        details = false; allTodos = false; allHelpers = false; unfolded = false; sentence = ''; told = '';
        thinking.set(false);
        for (const tile of tiles.values()) tile.el.remove();
        tiles.clear();
      }
      const asking = next.asks.length > 0;
      if (asking !== folded) { folded = asking; unfolded = false; }
      open = next; talk = nextTalk;
      draw();
    },
    tick,
    stop() { clearTimeout(later); },
  };
}
