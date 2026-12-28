// Capiz › Code: the small pieces of the conversation around the cards: what the person said (with its saved copy), notices,
// messages that wait, a question on the side, the goal. Texts of tools and commands are plain text, never markdown.

import { cloudOf } from './model.mjs';
import { EASE } from './motion.mjs';
import { createProse } from './talk-prose.mjs';

const LONG = 900;
const LINES = 12;

/** Changes the children of `box` to `nodes` in this order without touching the ones that stay. */
export function place(box, nodes) {
  nodes.forEach((node, i) => { if (box.children[i] !== node) box.insertBefore(node, box.children[i] || null); });
  while (box.children.length > nodes.length) box.lastElementChild.remove();
}

/** help.does(code) → { label, run } or null, from talk.mjs. */
export function createSaid(ctx, help) {
  const { kit, h, t, fmt, parts, act, page } = ctx;

  /** The time of today, else how long ago. */
  const when = (at) => (new Date(at).toDateString() === new Date().toDateString() ? fmt.dateTime(at, { style: 'time' }) : fmt.relTime(at));

  /** One message of the person. copy: '' | 'yes' | 'none' (see talk.mjs), told: said while it worked. */
  function bubble(item, { told = false } = {}) {
    const text = parts.bubble(item.text);
    const long = item.text.length > LONG || item.text.split('\n', LINES + 1).length > LINES;
    const chips = [];
    if (item.point) chips.push(h('span', { class: 'hs-code-talk-chip', title: item.point.selector || null }, kit.icon('code:point', { size: 12 }), h('span', { text: kit.cleanText(item.point.text, 60) ? t('talkPoint', { text: kit.cleanText(item.point.text, 60) }) : t('talkPointPlain') })));
    if (item.images) chips.push(h('span', { class: 'hs-code-talk-chip' }, kit.icon('image', { size: 12 }), h('span', { text: t('talkImages', { count: item.images }) })));
    if (long) {
      // The text gets its own box: cut lines must not show in the space around it.
      text.replaceChildren(h('span', null, ...text.childNodes));
      text.classList.add('is-long');
      const more = h('button', { class: 'hs-code-talk-link', text: t('talkMore'), aria: { expanded: 'false' }, on: { click: () => { const all = text.classList.toggle('is-long') === false; more.textContent = t(all ? 'talkLess' : 'talkMore'); more.setAttribute('aria-expanded', String(all)); } } });
      chips.push(more);
    }
    const slot = h('span', { class: 'hs-code-talk-side' });
    if (told) slot.append(h('span', { class: 'hs-code-talk-told is-while', text: t('talkTold') }));
    const el = h('div', { class: 'hs-code-talk-said' }, slot, text, chips.length ? h('div', { class: 'hs-code-talk-chips' }, ...chips) : null);
    if (!item.text.trim()) text.hidden = true;
    let shown = '';
    return {
      el,
      copy(kind, request, why = '') {
        if (told || kind === shown) return;
        shown = kind;
        if (!kind) { slot.replaceChildren(); return; }
        if (kind === 'none') { slot.replaceChildren(h('span', { class: 'hs-code-talk-told', text: t('talkCopyNone'), title: why || null })); return; }
        const label = `${t('talkCopy')} ${when(item.at)}`;
        slot.replaceChildren(h('button', { class: 'hs-code-talk-copy', title: t('talkCopyHint'), aria: { label: `${label}. ${t('talkCopyHint')}` }, on: { click: () => help.toCopy(request) } },
          kit.icon('code:copies', { size: 12 }), h('span', { class: 'hs-code-talk-copy-word', text: t('talkCopy') }), h('span', { text: when(item.at) })));
      },
    };
  }

  /** Two lines close to one: older parts were shortened for the model. It stays at its place in the conversation. */
  function shortened(item) {
    const size = (tokens) => fmt.compact(tokens).toLowerCase();
    const text = item.before > 0 && item.after > 0 ? t('talkShortened', { before: size(item.before), after: size(item.after) }) : t('talkShortenedPlain');
    const side = () => {
      const drawing = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [name, value] of [['viewBox', '0 0 100 12'], ['preserveAspectRatio', 'none'], ['aria-hidden', 'true']]) drawing.setAttribute(name, value);
      for (const d of ['M0 1H62C82 1 80 6 100 6', 'M0 11H62C82 11 80 6 100 6']) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        line.setAttribute('d', d);
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        drawing.append(line);
      }
      return drawing;
    };
    const words = h('p', { text });
    const el = h('div', { class: 'hs-code-talk-short', role: 'note' }, side(), h('div', null, words, h('small', { text: t('talkShortenedWhy') })), side());
    return {
      el, help() {},
      arrive() {
        if (parts.still) return;
        const how = { duration: 420, easing: EASE };
        for (const [i, line] of [...el.querySelectorAll('path')].entries()) line.animate([{ transform: `translateY(${i % 2 ? 5 : -5}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], how);
        words.parentElement.animate([{ opacity: 0 }, { opacity: 1 }], { ...how, delay: 160, fill: 'backwards' });
      },
    };
  }

  /** A notice: a text of Capiz for its code, or omp's own words (also the answer of a "/" command). */
  function notice(item) {
    if (item.mark === 'shortened') return shortened(item);
    const told = item.code ? page.errorText(item.code) : null;
    const own = String(item.text || '').trim();
    const plain = !told && item.level === 'info';
    const does = told ? help.does(item.code) : null;
    const button = does ? kit.button({ label: does.label || told.button, size: 'small', onClick: (event, handle) => does.run(handle) }) : null;
    const text = h('p', { text: told ? told.text : own });
    const el = h('div', { class: 'hs-code-talk-notice', dataset: { level: item.level || 'info' }, role: item.level === 'error' ? 'alert' : null },
      kit.icon(item.level === 'info' ? 'info' : 'warning', { size: 14 }), h('div', null, text, told && own ? h('small', { text: own }) : null), button?.el);
    if (plain) text.classList.add('is-plain');
    // The words name the engine, and that can be another one by now.
    const again = () => { const now = told ? page.errorText(item.code).text : own; if (text.textContent !== now) text.textContent = now; };
    return { el, help(on) { again(); if (button) button.el.hidden = !on; } };
  }

  /** The person's messages that did not go in yet. */
  function queue() {
    const el = h('div', { class: 'hs-code-talk-queue', role: 'list' });
    const rows = new Map();
    function make(entry, session) {
      const wait = h('span', { class: 'hs-code-talk-told' });
      const now = h('button', { class: 'hs-code-talk-link', text: t('talkQueueSayNow'), on: { click: sayNow } });
      const drop = h('button', { class: 'hs-code-talk-icon', title: t('talkQueueRemove'), aria: { label: t('talkQueueRemove') }, on: { click: remove } }, kit.icon('close', { size: 12 }));
      const row = { el: h('div', { class: 'hs-code-talk-said is-queued', role: 'listitem' }, h('span', { class: 'hs-code-talk-side' }, h('span', { class: 'hs-code-talk-wait' }, kit.icon('queue', { size: 12 }), wait), now, drop), parts.bubble(entry.text, { queued: true })) };
      row.draw = (next) => { wait.textContent = t(next.when === 'now' ? 'talkQueueNow' : 'talkQueueAfter'); now.hidden = next.when === 'now'; };
      const busy = (on) => { now.disabled = on; drop.disabled = on; };
      const back = (waiting) => page.compose({ text: waiting.text, append: true, images: waiting.images });
      async function take() {
        busy(true);
        try {
          const { removed, waiting } = await act.queueRemove({ session, id: entry.id });
          if (!removed) page.say(t('talkQueueLate'));
          return removed ? waiting || { text: entry.text } : null;
        } catch (error) { page.fail(error); return null; } finally { busy(false); }
      }
      async function sayNow() {
        const waiting = await take();
        if (!waiting) return;
        // Taken out of the line, so it must not get lost: when it can't be sent it goes back into the field.
        try { await act.send({ session, text: waiting.text, ...(waiting.images?.length ? { images: waiting.images } : {}), when: 'now' }); } catch (error) { page.fail(error); if (ctx.state.open?.id === session) back(waiting); }
      }
      async function remove() {
        const waiting = await take();
        if (waiting) page.say(t('talkQueueRemoved'), { action: { label: t('talkQueueAgain'), onClick: () => back(waiting) } });
      }
      return row;
    }
    return {
      el,
      update(list, session) {
        for (const id of [...rows.keys()]) if (!list.some((entry) => entry.id === id)) rows.delete(id);
        for (const entry of list) { if (!rows.has(entry.id)) rows.set(entry.id, make(entry, session)); rows.get(entry.id).draw(entry); }
        place(el, list.map((entry) => rows.get(entry.id).el));
        el.hidden = !list.length;
      },
    };
  }

  /** A question on the side: a short answer next to the work, which goes on. */
  function aside() {
    const question = h('b');
    const wait = h('p', { class: 'hs-code-talk-aside-wait', text: t('talkAsideWaiting') });
    const own = h('p', { class: 'hs-code-caption', text: t('talkOwnWords') });
    const prose = createProse(ctx);
    const problem = h('p', { class: 'hs-code-talk-aside-failed' });
    const foot = h('small');
    const close = h('button', { class: 'hs-code-talk-icon', on: { click: end } }, kit.icon('close', { size: 12 }));
    const el = h('article', { class: 'hs-code-talk-aside', aria: { live: 'polite' }, hidden: true }, kit.icon('message', { size: 14 }), h('div', null, question, wait, own, prose.el, problem, foot), close);
    const closed = new Set();
    let now = null;
    let session = null;
    async function end() {
      if (now.done || now.error) { closed.add(now.id); el.hidden = true; return; }
      close.disabled = true;
      const { id } = now;                                            // null until Capiz has given it one
      try { await act.asideStop({ session }); if (id) closed.add(id); if (now?.id === id) el.hidden = true; } catch (error) { page.fail(error); }
      close.disabled = false;
    }
    return {
      el,
      update(next, id, busy) {
        now = next; session = id;
        const over = Boolean(next?.done || next?.error);
        el.hidden = !next || closed.has(next.id) || (over && !next.text && !next.error);   // stopped before it said anything
        if (el.hidden) return;
        question.textContent = kit.cleanText(next.question, 300) || t('talkAsideNameless');
        prose.set({ id: next.id, text: next.text || '', done: over });
        wait.hidden = over || Boolean(next.text);
        own.hidden = !next.text;
        problem.hidden = !next.error;
        problem.textContent = next.error ? page.errorText(next.error).text : '';
        foot.textContent = t(busy ? 'talkAsideBusy' : 'talkAside');
        const label = t(over ? 'talkAsideClose' : 'talkAsideStop');
        close.title = label; close.setAttribute('aria-label', label);
      },
    };
  }

  /** The goal it works towards, also while it rests. */
  function goal() {
    const text = h('b');
    const state = h('span');
    const more = kit.button({ label: '', size: 'small', onClick: (event, button) => change(paused ? 'resume' : 'pause', button) });
    const drop = kit.button({ label: '', kind: 'plain', size: 'small', className: 'hs-code-talk-quiet', onClick: (event, button) => change('drop', button) });
    const el = h('div', { class: 'hs-code-talk-goal', role: 'group', aria: { label: t('talkGoal') }, hidden: true }, kit.icon('code:goal', { size: 16 }), h('div', null, state, text), more.el, drop.el);
    let session = null;
    let paused = false;
    async function change(action, button) {
      button.setBusy(true);
      try { await act.goalSet({ session, action }); } catch (error) { page.fail(error); }
      button.setBusy(false);
    }
    return {
      el,
      update(now, id) {
        session = id;
        el.hidden = !now;
        if (!now) return;
        paused = now.state === 'paused';
        const over = now.state === 'done';
        text.textContent = kit.cleanText(now.objective, 400);
        const used = now.budget > 0 && now.used >= 0 ? t('talkGoalUsed', { share: fmt.pct(Math.min(1, now.used / now.budget)) }) : '';
        state.textContent = [t(over ? 'talkGoalDone' : 'talkGoal'), paused ? t('talkGoalPaused') : '', used].filter(Boolean).join(' · ');
        more.el.hidden = over;
        more.set({ label: t(paused ? 'talkGoalResume' : 'talkGoalPause'), icon: paused ? 'play' : 'pause' });
        drop.set({ label: t(over ? 'talkGoalClose' : 'talkGoalDrop') });
      },
    };
  }

  /** A model on the internet answers. This line stays in sight above the conversation for as long as that is so. */
  function cloud() {
    const who = h('b');
    const text = h('p');
    const el = h('div', { class: 'hs-code-talk-cloud', role: 'note', hidden: true }, kit.icon('globe', { size: 16 }), h('div', null, who, text), kit.button({ label: t('talkChooseModel'), size: 'small', onClick: () => page.openMenu('model') }).el);
    return {
      el,
      /** name: "provider/model", or nothing. */
      update(name) {
        el.hidden = !name;
        if (!name) return;
        const { provider, model } = cloudOf(kit.cleanText(name, 160));
        who.textContent = t('talkCloud', { model: fmt.modelName(model) });
        who.title = name;
        text.textContent = t('talkCloudWhy', { provider });
      },
    };
  }

  return { bubble, notice, queue, aside, goal, cloud, when };
}
