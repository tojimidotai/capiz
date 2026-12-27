// Capiz › Code: the saved copies as a line of requests (CODE-PLAN.md 6.3; look: "Journey" of the design). Oldest first, like
// the conversation beside it. A small stop stands for a copy, a big one for a request; parts that were set back branch off to
// the side. "Go back to here" first shows what would change (restore.look). That list is the question: its button goes back.

import { fileParts, historyRows, plannedFiles, wayForward, whyNotBack } from './side-model.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const SWAY = [3, -4, 4, -3, 3, -2];    // the line bends a little, like a trail on a map
const REASONS = { busy: 'sideBusy', other: 'sideBusyOther', broken: 'sideBroken', going: 'sideGoing', gone: 'headPlaceGone' };
const PORTION = 60;

export function createHistory(ctx, tools) {
  const { kit, h, t, parts, act, page, state, model } = ctx;
  const lines = document.createElementNS(SVG, 'svg');
  lines.setAttribute('class', 'hs-code-side-lines');
  lines.setAttribute('aria-hidden', 'true');
  const list = h('ol');
  const path = h('div', { class: 'hs-code-side-path' }, list);
  path.prepend(lines);
  const body = h('div', { class: 'hs-code-side-scroll' });
  const foot = h('div', { class: 'hs-code-side-foot', role: 'status' });
  const el = tools.pane('history', body, foot);

  let project = null;
  let points = null;                   // { state: 'waiting' | 'ready' | 'failed', list, error }
  let looking = null;                  // { request, undo, state: 'waiting' | 'ready' | 'failed' | 'going', plan, error, replaceYours, partly }
  let kept = [];                       // files that stayed as the person changed them, from the last going back
  let most = PORTION;
  let marked = null;                   // the request that the history was opened for
  let toEnd = true;
  let toCard = false;
  let lost = false;                    // the copy that was asked for is no longer there
  let asked = 0;
  let drawn = '';
  let frame = 0;

  new ResizeObserver(() => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; drawLines(); }); }).observe(path);

  async function load({ quiet = false } = {}) {
    const id = project;
    asked += 1;
    const turn = asked;
    if (!quiet || points?.state !== 'ready') points = { state: 'waiting', list: [], error: null };
    draw();
    try {
      const answer = await act.restoreList({ project: id });
      if (turn === asked) points = { state: 'ready', list: answer.points || [], error: null };
    } catch (error) { if (turn === asked) points = { state: 'failed', list: [], error }; }
    if (turn === asked) draw();
  }

  function enter(id) { project = id; points = null; looking = null; kept = []; most = PORTION; toEnd = true; lost = false; drawn = ''; }

  // ---------- going back ----------
  async function look(request, { partly = false } = {}) {
    const id = state.open?.session?.project;
    if (!id || !Number.isFinite(request)) return;
    if (id !== project) enter(id);                                // asked for before this view was ever drawn
    lost = false;
    const mine = { request, state: 'waiting', plan: null, error: null, replaceYours: false, partly };
    looking = mine;
    toCard = true;
    draw();
    try { mine.plan = await act.restoreLook({ project: id, request }); mine.state = 'ready'; } catch (error) { mine.error = error; mine.state = 'failed'; }
    if (looking === mine) { toCard = true; draw(); }
  }
  async function go() {
    const mine = looking;
    const id = project;
    mine.state = 'going';
    mine.error = null;
    draw();
    try {
      const answer = await act.restoreGo({ project: id, request: mine.request, replaceYours: mine.replaceYours });
      if (looking !== mine || project !== id) return;
      kept = answer.kept || [];
      looking = null;
      toEnd = true;
      void load({ quiet: true });
    } catch (error) {
      if (looking !== mine || project !== id) return;
      if (error.message === 'back_partly') { void look(mine.request, { partly: true }); void load({ quiet: true }); return; }
      mine.error = error;
      mine.state = 'ready';
      draw();
    }
  }
  function close() {
    const request = looking?.request;
    looking = null;
    draw();
    list.querySelector(`[data-copy="${request}"] button`)?.focus({ preventScroll: true });
  }

  const CHANGE = { added: ['minus', 'sideLookNew'], changed: ['code:undo', 'sideLookChanged'], removed: ['plus', 'sideLookRemoved'] };
  const CHANGE_FORWARD = { added: ['minus', 'sideLookNewUndo'], changed: ['code:redo', 'sideLookChangedUndo'], removed: ['plus', 'sideLookRemoved'] };
  function planned(change, undo) {
    const { name, folder } = fileParts(change.path);
    const words = undo ? CHANGE_FORWARD : CHANGE;
    const [glyph, key] = words[change.kind] || words.changed;
    return h('li', null, kit.icon(glyph, { size: 12 }), h('p', null, h('b', { text: kit.cleanText(name, 120), title: kit.cleanText(change.path, 300) }), folder ? h('span', { text: ` ${kit.cleanText(folder, 120)}/` }) : null,
      h('small', { text: t(key) })));
  }
  function card(copy, why) {
    const { undo } = copy;
    const { plan, error, partly } = looking;
    const going = looking.state === 'going' || why === 'going';
    const title = h('h3', { tabIndex: -1, text: undo ? t('sideLookTitleUndo') : t('sideLookTitle', { time: tools.when(copy.at) }) });
    const cancel = (label) => kit.button({ label: t(label), size: 'small', disabled: going, onClick: close });
    const content = [title];
    if (partly && !error) content.push(tools.banner({ tone: 'warn', text: t('sideBackPartly'), live: true }));
    if (looking.state === 'waiting') content.push(h('p', { class: 'hs-code-side-wait', role: 'status' }, kit.spinner({ size: 12 }), t('sideLookLoading')), h('div', { class: 'hs-code-actions' }, cancel('sideCancel')));
    else if (looking.state === 'failed') {
      const told = page.errorText(error);
      content.push(tools.banner({ tone: 'warn', text: told.text, live: true }), h('div', { class: 'hs-code-actions' }, kit.button({ label: t('tryAgain'), size: 'small', onClick: () => void look(looking.request, { partly }) }), cancel('sideClose')));
    } else {
      const yours = plan.yours || [];
      const back = plannedFiles(plan, looking.replaceYours);
      content.push(h('p', { text: back.length ? t(partly ? 'sideStillDifferent' : undo ? 'sideLookFilesUndo' : 'sideLookFiles', { count: plan.files + back.length - plan.back.length }) : t(yours.length ? 'sideLookOnlyYours' : 'sideLookNothing') }));
      if (back.length) content.push(tools.portions(h('ul', { class: 'hs-code-side-plan' }), back, (change) => planned(change, undo), 8));
      if (yours.length) {
        const too = kit.checkbox({ label: t('sideLookYoursToo'), checked: looking.replaceYours, disabled: going, onChange: (on) => { looking.replaceYours = on; draw(); } });
        content.push(h('div', { class: 'hs-code-side-yours' }, h('p', { text: t(looking.replaceYours ? 'sideLookYoursBack' : 'sideLookYours', { count: yours.length }) }), h('p', { class: 'is-paths', text: tools.names(yours, 8) }), too.el));
      }
      if (error) content.push(tools.banner({ tone: 'warn', text: page.errorText(error).text, live: true }));
      const can = back.length > 0;
      if (can) content.push(h('p', { class: 'is-quiet', text: undo ? t('sideLookTalkUndo') : `${t('sideLookTalk')} ${t('sideLookMeanwhile')} ${t('sideLookOutside')}` }));
      if (can && why && !going) content.push(tools.banner({ glyph: 'clock', text: t(REASONS[why]) }));
      content.push(h('div', { class: 'hs-code-actions' },
        can ? kit.button({ label: t(undo ? 'sideGoUndo' : 'sideGo'), icon: undo ? 'code:redo' : 'code:undo', kind: 'primary', size: 'small', busy: going, disabled: Boolean(why) && !going, onClick: () => void go() }) : null, cancel(can ? 'sideCancel' : 'sideClose')));
    }
    return h('div', { class: 'hs-code-side-card', role: 'group', aria: { label: title.textContent } }, ...content);
  }

  // ---------- the line ----------
  async function reveal(row) {
    if (row.session !== state.open?.id) await page.openSession(row.session);
    if (page.narrow()) page.closeSide();
    page.reveal(row.request);
  }
  function about(row) {
    if (row.now) return [t('sideNow')];
    const words = [];
    const other = row.session !== state.open?.id ? state.sessions.find((entry) => entry.id === row.session) : null;
    if (other) words.push(t('sideElsewhere', { name: kit.cleanText(other.name, 40) || t('nameless') }));
    if (row.aside) words.push(t('sideAside'));
    if (row.state === 'stopped') words.push(t('sideWasStopped'));
    if (row.state === 'error') words.push(t('sideWasError'));
    words.push(row.files ? t('fileCount', { count: row.files }) : t('sideNoFiles'));
    if (row.checks?.look) words.push(h('span', { class: 'is-warn', text: t('sideLook', { count: row.checks.look }) }));
    else if (row.checks?.ok) words.push(row.checks.skipped ? t('sidePassed', { count: row.checks.ok }) : t('sideAllPassed', { count: row.checks.ok }));
    return words;
  }
  const between = (words) => words.flatMap((word, index) => (index ? [' · ', word] : [word]));
  function draws(row, why, turn) {
    if (row.type === 'day') return h('li', { class: 'hs-code-side-day', text: tools.day(row.at) });
    if (row.type === 'here') return h('li', { class: 'hs-code-side-here', aria: { current: 'true' } }, h('i', { class: 'hs-code-side-node is-here' }), h('b', { text: t('sideHere') }));
    if (row.type === 'copy') {
      const open = looking?.request === row.request;
      const time = tools.clock(row.at);
      const button = open || row.here ? null : kit.button({ label: t('sideBack'), kind: 'plain', size: 'small', disabled: Boolean(why), disabledReason: why ? t(REASONS[why]) : '', ariaLabel: t('sideBackTo', { time: tools.when(row.at) }), onClick: () => void look(row.request) });
      return h('li', { class: ['hs-code-side-copy', row.aside && 'is-aside', open && 'is-open'], dataset: { copy: row.request } }, h('i', { class: 'hs-code-side-node is-stop' }),
        h('div', { class: 'hs-code-side-copy-top' }, h('span', { text: t(row.undo ? 'sideCopyUndo' : 'sideCopyAt', { time }) }), button), open ? card(row, why) : null);
    }
    const glyph = row.now ? '' : row.state === 'stopped' ? 'stop' : row.state === 'error' ? 'warning' : row.state === 'completed' && !row.aside ? 'check' : '';
    const node = h('i', { class: ['hs-code-side-node', row.aside ? 'is-aside' : row.now ? 'is-now' : 'is-request', row.state === 'error' && 'is-warn'] }, glyph && !row.aside ? kit.icon(glyph, { size: 11 }) : null);
    node.style.setProperty('--sway', `${row.aside ? 0 : SWAY[turn % SWAY.length]}px`);
    const title = model.shortText(kit.cleanText(row.text, 200), 120) || t('sideNameless', { count: row.request });
    return h('li', { class: ['hs-code-side-mile', row.aside && 'is-aside', marked === row.request && 'is-marked'], aria: { current: row.now ? 'true' : null } }, node,
      h('button', { title: t('sideRequestOpen'), on: { click: () => void reveal(row) } }, h('b', { text: title }), h('small', null, ...between(about(row))), row.copied ? null : h('small', { text: t('sideNoCopy') })));
  }

  function draw() {
    if (el.hidden || !state.open?.session) return;
    const { open } = state;
    const folder = state.projects.find((entry) => entry.id === project);
    const why = whyNotBack(state);
    const none = folder?.copies === 'none';
    const line = () => (points?.state === 'ready' ? historyRows(points.list, { open, sessions: state.sessions, max: most }) : { rows: [], hidden: 0 });
    let { rows, hidden } = line();
    if (looking && points?.state === 'ready' && !rows.some((row) => row.type === 'copy' && row.request === looking.request)) {
      if (hidden) { most = Infinity; ({ rows, hidden } = line()); }
      if (!rows.some((row) => row.type === 'copy' && row.request === looking.request)) { looking = null; lost = true; }
    }
    const forward = points?.state === 'ready' ? wayForward(points.list, open) : null;
    const key = JSON.stringify([project, points?.state, points?.error?.message, rows, hidden, why, none, folder?.copiesWhy, looking, looking?.error?.message, marked, forward?.request, kept, lost, open.id]);
    if (key !== drawn) {
      drawn = key;
      const top = body.scrollTop;
      kit.keepFocus(el, () => {
        if (rows.length) {
          let turn = 0;
          list.replaceChildren(...(hidden ? [h('li', { class: 'hs-code-side-earlier' }, kit.button({ label: t('sideEarlier', { count: hidden }), size: 'small', kind: 'plain', onClick: () => { most += 200; draw(); } }).el)] : []),
            ...rows.map((row) => draws(row, why, row.type === 'request' ? turn++ : turn)));
          body.replaceChildren(...(lost ? [tools.banner({ tone: 'warn', text: t('sideCopyGone'), live: true })] : []), path);
        } else body.replaceChildren(...rest({ none, folder }));
        foot.replaceChildren(...below({ why, forward, rows }));
      });
      foot.hidden = !foot.childNodes.length;
      body.scrollTop = top;
      drawLines();
    }
    if (!rows.length) return;
    if (toCard && looking) {
      toCard = false;
      toEnd = false;
      const at = list.querySelector('.hs-code-side-copy.is-open');
      at?.scrollIntoView({ block: at.offsetHeight > body.clientHeight ? 'start' : 'nearest' });
      if (looking.state === 'ready' || looking.state === 'failed') at?.querySelector('h3')?.focus({ preventScroll: true });
    } else if (toEnd) { toEnd = false; const at = marked && list.querySelector('.is-marked'); if (at) at.scrollIntoView({ block: 'center' }); else body.scrollTop = body.scrollHeight; }
  }
  function rest({ none, folder }) {
    if (none) return [tools.empty({ glyph: 'code:copies', title: t('sideNoCopies'), text: `${page.errorText(folder.copiesWhy || 'copies_none').text} ${t('sideNoCopiesText')}` })];
    if (folder?.missing) return [parts.failed(page.errorText('folder_gone'), () => page.goStart())];
    if (!points || points.state === 'waiting') return [parts.waiting(t('sideHistoryLoading'))];
    if (points.state === 'failed') return [parts.failed(page.errorText(points.error), () => void load())];
    return [tools.empty({ glyph: 'code:copies', title: t('sideHistoryNone'), text: t('sideHistoryNoneText') })];
  }
  /** The line below: what is going on, the way forward again, or how it works. */
  function below({ why, forward, rows }) {
    if (!rows.length) return [];
    if (why === 'going' || looking?.state === 'going') return [kit.spinner({ size: 12 }), h('p', { text: t('sideGoing') })];
    foot.classList.toggle('is-back', Boolean(forward) && !why && looking?.request !== forward.request);
    if (why) return [h('p', { text: t(REASONS[why]) })];
    if (forward && looking?.request !== forward.request) {
      const here = rows.find((row) => row.here);
      const text = here ? t('sideWentBackTo', { time: tools.when(here.at) }) : t('sideWentBack');
      return [kit.icon('code:copies', { size: 14 }), h('p', null, text, kept.length ? h('small', { text: t('sideKept', { names: tools.names(kept, 3) }) }) : null),
        kit.button({ label: t('sideGoUndo'), icon: 'code:redo', size: 'small', onClick: () => void look(forward.request) }).el];
    }
    return [h('p', { text: t('sideHistoryFoot') })];
  }

  // ---------- the drawn line behind the stops ----------
  const mark = (tag, attrs) => { const node = document.createElementNS(SVG, tag); for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value)); return node; };
  const bend = (a, b) => { const tall = (b.y - a.y) * 0.45; return `C${a.x} ${a.y + tall} ${b.x} ${b.y - tall} ${b.x} ${b.y}`; };
  const through = (stops) => (stops.length > 1 ? `M${stops[0].x} ${stops[0].y}${stops.slice(1).map((stop, i) => bend(stops[i], stop)).join('')}` : '');
  /** One height line of a map around a place. */
  function ring(at, radius, seed) {
    const count = 22;
    const dots = Array.from({ length: count }, (_, k) => { const a = (k / count) * Math.PI * 2; const r = radius * (1 + 0.07 * Math.sin(2 * a + seed) + 0.045 * Math.sin(3 * a - seed)); return [at.x + r * Math.cos(a), at.y + r * Math.sin(a)]; });
    const mid = (p, q) => `${((p[0] + q[0]) / 2).toFixed(1)} ${((p[1] + q[1]) / 2).toFixed(1)}`;
    return `M${mid(dots[count - 1], dots[0])}${dots.map((p, k) => `Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${mid(p, dots[(k + 1) % count])}`).join('')}Z`;
  }
  function drawLines() {
    if (!path.isConnected || el.hidden) return;
    const box = path.getBoundingClientRect();
    if (!box.height) return;
    const spot = (node) => { const rect = node.getBoundingClientRect(); return { x: Math.round((rect.left + rect.width / 2 - box.left) * 10) / 10, y: Math.round((rect.top + rect.height / 2 - box.top) * 10) / 10 }; };
    const all = [...list.querySelectorAll('.hs-code-side-node')];
    const beside = (node) => node.parentNode.classList.contains('is-aside');
    const main = all.filter((node) => !beside(node));
    const walked = main.map(spot);
    const end = walked[walked.length - 1];
    const last = all.length ? main[main.length - 1] : null;
    const nodes = [];
    const ink = mark('linearGradient', { id: 'hsCodeSideInk', gradientUnits: 'userSpaceOnUse', x1: 0, y1: 0, x2: 0, y2: end ? Math.max(1, end.y) : 1 });
    ink.append(mark('stop', { offset: 0, class: 'is-accent' }), mark('stop', { offset: 0.55, class: 'is-accent' }), mark('stop', { offset: 1, class: 'is-ok' }));
    nodes.push(ink);
    if (last?.matches('.is-here, .is-now')) [15, 19.5, 24].forEach((radius, i) => nodes.push(mark('path', { class: 'ring', d: ring(end, radius, 1 + i * 0.4), opacity: [0.55, 0.34, 0.18][i] })));
    if (walked.length > 1) nodes.push(mark('path', { class: 'walked', d: through(walked) }));
    // What was set aside leaves the line at the stop before it and runs beside it.
    let from = null;
    all.forEach((node, index) => {
      if (!beside(node)) { from = null; return; }
      const at = spot(node);
      const start = from || (index ? spot(all[index - 1]) : null);
      if (start) nodes.push(mark('path', { class: 'side', d: `M${start.x} ${start.y}${bend(start, at)}` }));
      from = at;
    });
    if (end) nodes.push(mark('path', { class: 'ahead', d: `M${end.x} ${end.y + 14}L${end.x} ${Math.round(box.height)}` }));
    lines.replaceChildren(...nodes);
  }

  return {
    el,
    look: (request) => { void look(request); },
    update(_, change) {
      const id = state.open?.session?.project || null;
      if (id !== project) enter(id);
      if (!project) return;
      const wanted = state.ui.side.request;
      if (wanted !== marked) { marked = wanted; if (!looking) toEnd = true; }
      if (change.all || !points || change.has('restore')) void load({ quiet: true });
      else if (change.has('ui', 'open', 'session', 'sessions', 'projects') || (change.has('items') && (!change.items.size || [...change.items].some((item) => ['user', 'result'].includes(state.open.find(item)?.kind))))) draw();
    },
    leave() { lost = false; cancelAnimationFrame(frame); frame = 0; },
    hide() { cancelAnimationFrame(frame); frame = 0; },
  };
}
