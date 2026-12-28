// Capiz › Code: the card of the running request: what it does right now, how far the to-do list is, the time, its helpers,
// its last thought, and behind "Details" every step. While a question is open the card is folded to one line; the question
// (asks.mjs) stands below it. Nothing here guesses: without a to-do list there is no "step 3 of 5".

import * as model from './model.mjs';
import { EASE } from './motion.mjs';
import { changesFiles, finishedSince, headlineOf, lastThought, logOf, piecesOf, recentSteps, sinceResult, titleOf, todoRows, workOf } from './talk-model.mjs';
import { createCrew } from './talk-crew.mjs';
import { createLog } from './talk-log.mjs';
import { place } from './talk-said.mjs';
import { createSoft } from './talk-soft.mjs';

const SHOTS = 4;                                                     // the newest pictures it looked at

export function createWork(ctx) {
  const { kit, h, t, fmt, parts, act, page } = ctx;
  let open = null;                                                   // { id, session, live, … } of the engine
  let talk = null;
  let live = null;                                                   // open.live, without the old list while a new request starts
  let details = false;
  let allTodos = false;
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
  const crew = createCrew(ctx, { hub: mark, head: hero });
  const seenRow = h('div', { class: 'hs-code-talk-shots' });
  const seen = h('div', { class: 'hs-code-talk-seen', hidden: true }, h('p', { class: 'hs-code-caption', text: t('talkSeen') }), seenRow);
  const noteText = h('p');
  const note = h('div', { class: 'hs-code-talk-note' }, noteText, kit.button({ label: t('talkStop'), size: 'small', icon: 'stop', onClick: stopAll }).el);
  const thoughtLine = h('span', { class: 'hs-code-talk-think-line' });
  const thinkButton = h('button', { class: 'hs-code-talk-think' }, kit.icon('code:brain', { size: 14 }), h('b', { text: t('talkThinking') }), thoughtLine, kit.icon('chevron-right', { size: 10 }));
  const thinkText = h('p', { class: 'hs-code-talk-thought' });
  const thinkMore = h('div', { class: 'hs-code-talk-think-more', tabIndex: -1 }, thinkText);
  const think = h('div', { class: 'hs-code-talk-thinking' }, thinkButton, thinkMore);
  const thinking = parts.disclose(thinkButton, thinkMore, { onChange: () => drawThought() });
  const body = h('div', { class: 'hs-code-talk-body' }, log.el, steps, allButton.el, seen, note, think);
  const card = h('article', { class: 'hs-code-card hs-code-talk-card', dataset: { tone: 'work' }, aria: { label: t('talkFolded') } }, hero, crew.el, line.el, body);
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

  // ---------- the sentence and the clock ----------
  const sentence = createSoft(now, { parts });
  function tick(time = Date.now()) {
    if (!open) return;
    const { live } = open;
    const from = Number(live.since) || 0;
    clock.textContent = from > 0 ? fmt.duration(Math.max(0, time - from) / 1000) : '';
    if (live.retry) {
      const left = Math.ceil((Number(live.retry.at) - time) / 1000);
      extra.textContent = left > 0 ? t('talkRetryIn', { attempt: live.retry.attempt, time: fmt.duration(left) }) : t('talkRetryNow', { attempt: live.retry.attempt });
    } else extra.textContent = live.loop ? t('talkLoop') : '';
    crew.tick(time);
  }

  // ---------- steps ----------
  const rows = new Map();                                            // key → row
  let settled = false;                                               // the steps were drawn before: what changes now is news
  function makeRow() {
    const group = h('span', { class: 'hs-code-talk-group' });
    const dot = h('i', { class: 'hs-code-dot' });
    const text = h('b');
    const small = h('small');
    return { li: h('li', null, group, dot, text, small), group, dot, text, small, state: '' };
  }
  function drawSteps() {
    const { before, after, rows: todos } = todoRows(live, { all: allTodos });
    const own = !todos.length ? recentSteps(talk) : [];
    const list = todos.length ? [
      ...(before ? [{ key: 'before', state: 'done', text: t('talkBefore', { count: before }) }] : []), ...todos.map((todo, i) => ({ ...todo, key: `todo-${before + i}` })),
      ...(after ? [{ key: 'after', state: 'open', text: t('talkAfter', { count: after }) }] : []),
    ] : own.map((item) => ({
      key: item.id, text: nameOf(item), small: kit.cleanText(item.target, 120), code: true,
      state: item.state === 'writing' || item.state === 'running' || item.state === 'waiting' ? 'now' : item.state === 'done' ? 'done' : 'off',
    }));
    const working = live.helpers.filter((helper) => helper.state === 'working').length;
    steps.hidden = !list.length || details;
    const moves = settled && !steps.hidden && !parts.still && !document.hidden;
    const places = moves ? new Map([...steps.children].map((li) => [li, li.offsetTop])) : null;
    const changed = [];
    for (const [key, row] of rows) if (!list.some((entry) => entry.key === key)) { row.li.remove(); rows.delete(key); }
    for (const entry of list) {
      if (!rows.has(entry.key)) rows.set(entry.key, makeRow());
      const row = rows.get(entry.key);
      if (row.state !== entry.state) {
        if (row.state) changed.push([row, entry.state]);
        row.state = entry.state;
        row.li.className = { done: 'is-done', now: 'is-now', off: 'is-off' }[entry.state] || '';
        if (entry.state === 'now') row.li.setAttribute('aria-current', 'step'); else row.li.removeAttribute('aria-current');
      }
      row.group.textContent = entry.group || ''; row.group.hidden = !entry.group;
      if (row.text.textContent !== entry.text) row.text.textContent = entry.text;
      const small = entry.state === 'now' && working ? t('talkHelpers', { count: working }) : entry.small || '';
      if (row.small.textContent !== small) row.small.textContent = small;
      row.small.classList.toggle('is-code', Boolean(entry.code) && small === entry.small);
      row.small.hidden = !small;
    }
    place(steps, list.map((entry) => rows.get(entry.key).li));
    allButton.el.hidden = steps.hidden || !(before || after);
    if (places) moveSteps(places, changed);
    settled = true;
  }
  /** A finished step draws its check, the others slide up to their new place, a new one comes from below. */
  function moveSteps(places, changed) {
    for (const li of steps.children) {
      if (!places.has(li)) { parts.rise(li); continue; }
      const off = places.get(li) - li.offsetTop;
      if (off) li.animate([{ transform: `translateY(${off}px)` }, { transform: 'none' }], { duration: 340, easing: EASE });
    }
    for (const [row, state] of changed) {
      if (state === 'done') row.dot.animate([{ clipPath: 'inset(-2px 100% -2px -2px)' }, { clipPath: 'inset(-2px -2px -2px -2px)' }], { duration: 380, easing: EASE, pseudoElement: '::before' });
      if (state === 'now') row.text.animate([{ opacity: 0.4, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 340, easing: EASE });
    }
  }
  const nameOf = (step) => { const { text, key, name } = titleOf(step); return kit.cleanText(text, 160) || t(key, { name: kit.cleanText(name, 40) }); };

  // ---------- what it looked at ----------
  const shown = new Map();                                           // which picture → its button; one that is there is not fetched again
  function drawSeen(items) {
    const found = items.filter((item) => item.kind === 'step' && item.pictures > 0).slice(-SHOTS);
    const keyOf = (item) => `${item.id}:${item.pictures}`;
    seen.hidden = !found.length || details;
    for (const key of shown.keys()) if (!found.some((item) => keyOf(item) === key)) shown.delete(key);
    for (const item of found) if (!shown.has(keyOf(item))) shown.set(keyOf(item), ctx.shots.one(open.id, item, item.pictures - 1));
    place(seenRow, found.map((item) => shown.get(keyOf(item))));
  }

  // ---------- a result goes to the place where it stays ----------
  let last = null;                                                   // the steps of the last look, see finishedSince()
  let underway = false;
  function sendChanges(items) {
    const { now: next, done } = finishedSince(items, last);
    last = next;
    const step = done.findLast(changesFiles);
    const to = page.spot('changes');
    if (!step || !to || underway) return;
    const from = [crew.ring(step.helper), rows.get(step.id)?.dot, steps.querySelector('.is-now > .hs-code-dot'), mark.el].find((el) => el?.isConnected && ctx.inSight(el));
    if (!from) return;
    underway = true;
    parts.flow(from, to, { arrive: () => { underway = false; } });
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
    const items = sinceResult(talk);
    const work = workOf({ items });
    const stopping = session.phase === 'stopping';
    sentence.say(kit.cleanText(head.text, 160) || t(head.key, { name: kit.cleanText(head.name, 40) }), { quick: stopping });
    mark.set({ mood: head.mood });
    const at = Math.min(todos.total, todos.done + 1);
    const done = todos.total > 0 && todos.done === todos.total;
    const number = Math.max(Number(live.steps) || 0, work.steps);
    count.textContent = done ? t('talkStepsDone', { done: todos.done, total: todos.total }) : todos.total ? t('talkStepOf', { now: at, total: todos.total }) : number ? t('talkSteps', { count: number }) : '';
    tick();
    line.set({ ...piecesOf(todos), mood: stopping ? 'rest' : 'live' });
    const entries = logOf({ items }, work.answer);
    if (!entries.length) details = false;
    detailsButton.el.hidden = !entries.length;
    detailsButton.set({ label: t(details ? 'talkPlanSteps' : 'talkDetails'), title: t(details ? 'talkPlanStepsHint' : 'talkDetailsHint'), icon: details ? 'code:checklist' : 'list' });
    detailsButton.el.setAttribute('aria-pressed', String(details));
    log.el.hidden = !details;
    if (details) log.draw(entries, open.id);
    drawSteps();
    drawSeen(items);
    crew.el.hidden = details || !live.helpers.length;
    card.classList.toggle('is-folded', folded);
    thought = work.thought;
    drawThought();
    note.hidden = !(session.background && session.phase === 'working') || details;
    noteText.textContent = t('talkBackgroundNote');
    // Nothing below the line: no empty strip either.
    body.hidden = [...body.children].every((child) => child.hidden);

    foldText.hidden = !folded;
    fold.set(!folded || unfolded);
    if (folded) {
      const finished = live.helpers.filter((helper) => helper.state === 'done').length;
      const words = [todos.total ? t('talkStepsDone', { done: todos.done, total: todos.total }) : number ? t('talkSteps', { count: number }) : t('talkFolded'), finished ? t('talkHelpersDone', { count: finished }) : ''];
      foldText.querySelector('b').textContent = words.filter(Boolean).join(' · ');
    }
    // Now everything stands in its place: the lines find their way, and what is news moves.
    crew.draw(live.helpers, open.id);
    sendChanges(items);
    const next = [t(model.statusOf(open).key).replace(/…$/, ''), !folded && todos.total && todos.now ? `${count.textContent}: ${kit.cleanText(todos.now.text, 120)}` : ''].filter(Boolean).join('. ');
    if (next !== told) { told = next; spoken.textContent = next; }
  }

  return {
    el,
    /** talk: the running request, or null when its first item is not there yet. */
    update(next, nextTalk) {
      if (open?.id !== next.id || talk?.key !== nextTalk?.key) {
        details = false; allTodos = false; unfolded = false; told = ''; settled = false; last = null; underway = false;
        sentence.forget();
        thinking.set(false);
        crew.forget();
        shown.clear();
      }
      const asking = next.asks.length > 0;
      if (asking !== folded) { folded = asking; unfolded = false; }
      open = next; talk = nextTalk;
      draw();
    },
    tick,
    start() { crew.start(); },
    stop() { sentence.stop(); crew.stop(); },
  };
}
