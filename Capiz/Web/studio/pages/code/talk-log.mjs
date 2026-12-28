// Capiz › Code: the details of a request: every step in plain words, with what it ran and what came back. Each row opens.
// Titles come from the agent, targets and output from tools: all of it is plain text. Long lists show their end first.

import { titleOf, toolIcon } from './talk-model.mjs';
import { createProse } from './talk-prose.mjs';

const FIRST = 100;
const MORE = 300;
const LIVE = new Set(['writing', 'running']);
const WORDS = { waiting: 'talkStepWaiting', failed: 'talkStepFailed', refused: 'talkStepRefused', stopped: 'talkStepStopped' };

export function createLog(ctx, { card = false } = {}) {
  const { kit, h, t, fmt, parts, act, page, copy, shots } = ctx;
  const older = kit.button({ label: '', kind: 'plain', size: 'small', className: 'hs-code-talk-log-more', onClick: () => { room += MORE; hidden = null; draw(entries, session); list.firstElementChild?.querySelector('button')?.focus({ preventScroll: true }); } });
  const none = h('p', { class: 'hs-code-talk-log-none', text: t('talkLogEmpty') });
  const list = h('ul', { class: 'hs-code-talk-rows' });
  const el = h('div', { class: ['hs-code-talk-log', card && 'is-card'], role: 'region', aria: { label: t('talkLog') } }, older, none, list);
  const rows = new Map();                                           // id → row
  let entries = [];
  let session = null;
  let room = FIRST;
  let hidden = null;                                                 // how many rows at the start are left out

  const delta = (item) => {
    const add = Number(item.add) || 0;
    const del = Number(item.del) || 0;
    if (!add && !del) return null;
    return h('span', { class: 'hs-code-talk-delta', aria: { label: [add && t('talkAdded', { count: add }), del && t('talkRemoved', { count: del })].filter(Boolean).join(', ') }, role: 'img' },
      add ? h('i', { class: 'is-add', text: `+${fmt.num(add)}` }) : null, del ? h('i', { class: 'is-del', text: `−${fmt.num(del)}` }) : null);
  };

  /** What a step ran and what came back. Long output is fetched when the row opens, and again when the step has ended. */
  function stepPanel(row, panel) {
    const note = h('p', { class: 'hs-code-talk-out-note', role: 'status' });
    const out = parts.plain('');
    const problem = h('div');
    let asked = '';                                                // the state in which the whole output was asked for
    let whole = null;
    const what = h('div', { class: 'hs-code-talk-what' });
    let target = '';
    const see = kit.button({ label: '', size: 'small', onClick: () => page.openSide('changes', { request: row.item.request }) });
    const said = copy.box(out, t('talkCopyOut'), () => out.textContent);
    panel.append(what, said, note, see.el, problem);
    async function fetchAll() {
      const { item } = row;
      asked = item.state;
      problem.replaceChildren();
      note.textContent = t('talkStepAll');
      note.hidden = false;
      try {
        const got = await act.output({ session, item: item.id });
        if (row.item.id !== item.id || asked !== item.state) return;
        whole = got;
      } catch (error) {
        if (asked !== item.state) return;
        problem.replaceChildren(parts.failed(page.errorText(error), () => { void fetchAll(); }));
      }
      show();
    }
    function show() {
      const { item } = row;
      const live = LIVE.has(item.state);
      if ((item.target || '') !== target) {
        target = item.target || '';
        what.replaceChildren(...(target ? [item.tool === 'bash' ? commandOf(target) : parts.plain(target)] : []));
      }
      what.hidden = !target || Boolean(whole && !live);            // the whole text starts with what was run
      const text = whole && !live ? whole.text : item.tail || '';
      const low = out.scrollHeight - out.scrollTop - out.clientHeight < 24;
      if (out.textContent !== text) out.textContent = text;
      said.hidden = !text;
      if (live && low) out.scrollTop = out.scrollHeight;           // running output is followed, unless the person scrolled up
      const waits = item.long && !live && asked === item.state && !whole && !problem.childElementCount;
      const changed = !live && ((Number(item.add) || 0) + (Number(item.del) || 0)) > 0;   // then the change is the answer
      see.el.hidden = !changed;
      see.setLabel(t('talkSeeChange', { count: 1 }));
      note.textContent = waits ? t('talkStepAll') : whole?.cut && !live ? t('talkStepCut') : !text && !live && !changed && !problem.childElementCount ? t('talkStepNothing') : '';
      note.hidden = !note.textContent;
    }
    return () => {
      if (row.item.long && !LIVE.has(row.item.state) && asked !== row.item.state) { whole = null; void fetchAll(); }
      show();
    };
  }
  /** A command with hidden or look-alike characters gets no button: pasted somewhere else it would do another thing than one reads. */
  function commandOf(text) {
    const { el: code, odd } = parts.command(text);
    return odd ? code : copy.box(code, t('talkCopyCommand'), () => text.trimEnd());
  }
  function thoughtPanel(row, panel) {
    const text = h('p', { class: 'hs-code-talk-thought' });
    panel.append(text);
    return () => { if (text.textContent !== row.item.text) text.textContent = row.item.text; };
  }
  function wordsPanel(row, panel) {
    const prose = createProse(ctx);
    panel.append(prose.el);
    return () => prose.set(row.item);
  }

  function makeRow(item) {
    const glyph = h('span', { class: 'hs-code-talk-glyph' });
    const title = h('span', { class: 'hs-code-talk-row-title' });
    const note = h('span', { class: 'hs-code-talk-row-note' });
    const button = h('button', { class: 'hs-code-talk-row' }, glyph, title, note, kit.icon('chevron-right', { size: 9 }));
    const panel = h('div', { class: 'hs-code-talk-out' });
    const row = { item, el: h('li', null, button, panel), refresh: null, drawn: null, look: '', pictures: 0 };
    const toggle = parts.disclose(button, panel, {
      onOpen: () => { row.refresh = (item.kind === 'step' ? stepPanel : item.kind === 'thinking' ? thoughtPanel : wordsPanel)(row, panel); },
      onChange: (open) => { if (open) row.refresh(); },
    });
    row.draw = () => {
      const now = row.item;
      if (row.drawn === now) return;
      row.drawn = now;
      const icon = now.kind === 'thinking' ? 'code:brain' : now.kind === 'answer' ? 'message'
        : LIVE.has(now.state) ? 'live' : now.state === 'waiting' || now.state === 'refused' ? 'code:hand' : now.state === 'failed' ? 'warning' : now.state === 'stopped' ? 'stop' : toolIcon(now.real || now.tool);
      if (icon !== row.look) { row.look = icon; glyph.replaceChildren(icon === 'live' ? kit.spinner({ size: 13 }) : kit.icon(icon, { size: 13 })); }
      row.el.dataset.state = now.state || (now.done ? 'done' : 'running');
      if (now.kind === 'step') {
        const called = titleOf(now);
        title.textContent = kit.cleanText(called.text, 200) || t(called.key, { name: kit.cleanText(called.name, 40) });
        if ((now.pictures || 0) !== row.pictures) { row.pictures = now.pictures || 0; row.el.querySelector(':scope > .hs-code-talk-shots')?.remove(); if (row.pictures) button.after(shots.row(session, now)); }
        note.replaceChildren(...[
          now.helper ? h('span', { class: 'hs-code-talk-tag', text: t('talkStepByHelper') }) : null,
          WORDS[now.state] ? h('span', { class: 'hs-code-talk-state', text: t(WORDS[now.state]) }) : null,
          LIVE.has(now.state) ? h('span', { class: 'hs-code-unseen', text: t(now.state === 'writing' ? 'talkStepWriting' : 'talkStepRunning') }) : null,
          now.target ? h('code', { text: kit.cleanText(now.target, 160) }) : null, delta(now),
        ].filter(Boolean));
      } else if (now.kind === 'thinking') {
        title.textContent = !now.done ? t('talkThinking') : now.ms >= 1000 ? t('talkThoughtFor', { time: fmt.duration(now.ms / 1000) }) : t('talkThought');
        note.replaceChildren();
      } else {
        title.textContent = t('talkSaid');
        note.replaceChildren(h('span', { class: 'hs-code-talk-words', text: kit.cleanText(now.text, 160) }));
      }
      if (toggle.open) row.refresh();
    };
    return row;
  }

  /** The rows in their order; what is already there stays, so open rows and the keyboard's place do too. */
  function draw(next, id) {
    if (id !== session) { rows.clear(); list.replaceChildren(); session = id; room = FIRST; hidden = null; }
    entries = next;
    const least = Math.max(0, entries.length - room);
    if (hidden === null || least < hidden || least - hidden > MORE) hidden = least;   // rows don't slide away one by one
    const from = hidden;
    const shown = entries.slice(from);
    older.el.hidden = !from;
    if (from) older.setLabel(t('talkLogOlder', { count: from }));
    none.hidden = entries.length > 0;
    const keep = new Set(shown.map((item) => item.id));
    for (const [key, row] of rows) if (!keep.has(key)) { row.el.remove(); rows.delete(key); }
    let place = list.firstElementChild;
    for (const item of shown) {
      let row = rows.get(item.id);
      if (!row) { row = makeRow(item); rows.set(item.id, row); }
      row.item = item;
      row.draw();
      if (row.el === place) place = place.nextElementSibling; else list.insertBefore(row.el, place);
    }
  }
  return { el, draw };
}
