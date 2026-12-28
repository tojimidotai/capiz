// Capiz › Code: the conversation (VIEWS.md, builder B1). From top to bottom: earlier requests, each folded to one line · the
// newest request (what you said, its details, the answer, how it ended) · the working card · the questions (asks.mjs) · the
// goal · your messages that wait · a question on the side · what next.
// While it works only the newest request changes; the lines above it are not touched (talk-model.mjs, followTalks).

import * as model from './model.mjs';
import { EASE } from './motion.mjs';
import { checkWords, endOf, followTalks, helpOf, logOf, offerOf, repeatOf, talksOf, workOf } from './talk-model.mjs';
import { createCopy } from './talk-copy.mjs';
import { createEnd } from './talk-end.mjs';
import { createLog } from './talk-log.mjs';
import { createProse } from './talk-prose.mjs';
import { createSaid, place } from './talk-said.mjs';
import { createShots } from './talk-shots.mjs';
import { createWork } from './talk-work.mjs';

const ROOM = 40;                                                     // earlier requests shown at once
const PAGE = 200;                                                    // items fetched at once (the most the bridge gives)
const NO_COPY_YET = new Set(['starting', 'saving']);

export function create(frame) {
  const { kit, h, t, fmt, parts, act, page, scroll, state, slots } = frame;
  /** For all parts of the conversation: copying, pictures, and whether something can be seen (a dot does not start out of sight). */
  const ctx = {
    ...frame, copy: createCopy(frame), shots: createShots(frame),
    inSight(node) {
      const [a, b] = [node.getBoundingClientRect(), scroll.el.getBoundingClientRect()];
      return a.height > 0 && a.top >= b.top && a.bottom <= b.bottom && !(state.ui.side.open && page.narrow());
    },
  };

  // ---------- what buttons do ----------
  const projectOf = () => state.projects.find((entry) => entry.id === state.open?.session?.project) || null;
  /** The person's click sends this; it shows up as a message like any other. A session that broke is woken first. */
  async function send(what, button) {
    const { id, session } = state.open;
    button?.setBusy(true);
    try {
      if (session.phase === 'broken') await act.sessionRetry({ session: id });
      await act.send({ session: id, ...what, when: 'now' });
    } catch (error) { page.fail(error, { again: () => { if (state.open?.id === id) void send(what); } }); }
    button?.setBusy(false);
  }
  const carryOn = (button) => send({ text: t('talkSayCarryOn') }, button);
  const again = (button) => { const talk = newest(); return send(repeatOf(talk) || { text: t('talkSayCarryOn') }, button); };
  async function retry(button) {
    const { id } = state.open;
    button?.setBusy(true);
    try { await act.sessionRetry({ session: id }); } catch (error) { page.fail(error, { again: () => { if (state.open?.id === id) void retry(); } }); }
    button?.setBusy(false);
  }
  const DOES = {
    'carry-on': () => ({ run: carryOn }),
    again: () => ({ run: again, label: t('tryAgain') }),
    retry: () => ({ run: retry, label: t('tryAgain') }),
    setup: () => ({ run: () => page.goStart({ project: state.open?.session?.project }), label: t('talkSetup') }),
    engine: () => ({ run: () => page.leave('models'), label: t('talkChooseEngine') }),
    projects: () => ({ run: () => page.goStart() }),
    model: () => ({ run: () => page.openMenu('model'), label: t('talkChooseModel') }),
    other: () => {
      const here = state.open;
      const other = state.sessions.find((entry) => entry.project === here?.session?.project && entry.id !== here.id && model.isBusy(entry.phase));
      return other ? { run: () => page.openSession(other.id) } : null;
    },
  };
  const help = {
    carryOn,
    review: (button) => send({ text: t('talkSayReview') }, button),
    saveVersion: () => saveVersion(),
    does: (code) => DOES[helpOf(code, page.other())]?.() || null,
    button(does, code, { kind = 'secondary', label = '' } = {}) {
      const what = DOES[does]?.();
      return what ? kit.button({ kind, label: what.label || label || t('talkCarryOn'), onClick: (event, button) => what.run(button) }) : null;
    },
    /** While it works the history only opens there; at rest it also shows what going back would do. */
    toCopy: (request) => (model.isBusy(state.open?.session?.phase) ? page.openSide('history', { request }) : page.goBack(request)),
    /** The newest copy that was made before going back. */
    async undo(button) {
      const project = state.open.session.project;
      button.setBusy(true);
      try {
        const { points } = await act.restoreList({ project });
        const undo = points.filter((point) => point.undo).sort((a, b) => b.request - a.request)[0];
        if (undo) page.goBack(undo.request); else page.openSide('history');
      } catch (error) { page.fail(error); }
      button.setBusy(false);
    },
  };

  const pieces = createSaid(ctx, help);

  /** Everything of a request but its card: what was said, notices, details, the answer. For the newest one and for opened lines. */
  function createBody() {
    const before = h('div', { class: 'hs-code-view' });
    const foldButton = parts.fold({ glyph: 'check', className: 'hs-code-talk-alone' });
    const log = createLog(ctx, { card: true });
    const prose = createProse(ctx);
    const caption = h('p', { class: 'hs-code-caption', text: t('talkOwnWords') });
    let answer = '';
    const take = ctx.copy.words(() => answer);
    const words = h('div', { class: 'hs-code-talk-answer' }, caption, prose.el, take.el);
    const after = h('div', { class: 'hs-code-view' });
    const made = new Map();
    let entries = [];
    let key = null;
    let ended = '';
    const fold = parts.disclose(foldButton, log.el, { onChange: (open) => { if (open) log.draw(entries, state.open?.id); } });

    /** look: { running, broken, timed (its card says how long it took), answer (shown here), own (with the caption), skip: Set of notice ids, help: buttons in notices, copy(item), moves: what is new here may move } */
    function update(talk, work, look) {
      if (talk.key !== key) { key = talk.key; made.clear(); fold.set(false); }
      const first = [];
      const last = [];
      const fresh = [];
      let begun = false;
      for (const item of talk.items) {
        if (item.kind === 'step' || item.kind === 'answer') begun = true;
        if ((item.kind !== 'user' && item.kind !== 'notice') || look.skip?.has(item.id) || (look.hideFirst && item === talk.first)) continue;
        let piece = made.get(item.id);
        if (!piece) fresh.push(item.id);
        if (!piece || piece.item !== item) {
          piece = { item, ...(item.kind === 'user' ? pieces.bubble(item, { told: item !== talk.first }) : pieces.notice(item)) };
          made.set(item.id, piece);
        }
        if (item === talk.first) piece.copy(look.copy || '', talk.request, look.copyWhy);
        if (item.kind === 'notice') piece.help(Boolean(look.help) && !look.helped?.has(helpOf(item.code)));
        (item.kind === 'notice' && begun ? last : first).push(piece.el);
      }
      place(before, first); before.hidden = !first.length;
      place(after, last); after.hidden = !last.length;
      if (look.moves) for (const id of fresh) made.get(id).arrive?.();
      entries = look.running ? [] : logOf(talk, work.answer);
      foldButton.hidden = !entries.length;
      if (!entries.length) fold.set(false);
      else if (fold.open) log.draw(entries, state.open?.id);
      if (entries.length) {
        const ms = look.timed ? 0 : talk.result?.ms || 0;
        // A check only for a request that got to its end.
        const now = look.broken ? 'error' : talk.result?.state || 'none';
        if (now !== ended) {
          ended = now;
          foldButton.dataset.look = now;
          foldButton.firstElementChild.replaceWith(kit.icon({ completed: 'check', stopped: 'stop', none: 'list' }[now] || 'warning', { size: 14 }));
        }
        foldButton.querySelector('b').textContent = [ms >= 1000 ? t('talkWorked', { time: fmt.duration(ms / 1000) }) : '', work.steps ? t('talkSteps', { count: work.steps }) : '', work.helpers ? t('talkHelpers', { count: work.helpers }) : ''].filter(Boolean).join(' · ') || t('talkFolded');
      }
      prose.set(look.answer);
      answer = look.answer?.text.trim() || '';
      take.el.hidden = !look.answer?.done;
      words.hidden = prose.el.hidden;
      caption.hidden = !look.own;
    }
    return { els: [before, foldButton, log.el, words, after], update, get fresh() { return key; } };
  }

  // ---------- earlier requests ----------
  const olderButton = kit.button({ label: t('talkOlder'), kind: 'plain', size: 'small', icon: 'chevron-up', className: 'hs-code-talk-quiet', onClick: () => { void showOlder(); } });
  const older = h('div', { class: 'hs-code-talk-older', hidden: true }, olderButton.el);
  const past = h('div', { class: 'hs-code-view hs-code-talk-pasts', hidden: true });
  const lines = new Map();                                           // key → line
  let room = ROOM;
  let loading = false;

  function makeLine() {
    const button = parts.fold({ glyph: 'check' });
    const panel = h('div', { class: 'hs-code-talk-past-more' });
    const line = { el: h('div', { class: 'hs-code-talk-past' }, button, panel), talk: null, look: '', body: null };
    const facts = h('p');
    const see = kit.button({ label: '', size: 'small', onClick: () => page.openSide('changes', { request: line.talk.request }) });
    const back = kit.button({ label: t('talkGoBack'), size: 'small', icon: 'code:undo', onClick: () => page.goBack(line.talk.request) });
    const foot = h('div', { class: 'hs-code-talk-past-foot' }, facts, see.el, back.el);
    const drawPanel = () => {
      const { talk } = line;
      if (!line.body) { line.body = createBody(); panel.append(...line.body.els, foot); }
      const work = workOf(talk);
      const { result } = talk;
      const first = talk.first;
      const plain = first && !first.point && !first.images && first.text.trim() === model.shortText(first.text, 90);
      line.body.update(talk, work, { answer: work.answer, own: Boolean(result?.files), hideFirst: plain });
      const told = result?.checks.length ? checkWords(result.checks) : null;
      facts.textContent = [talk.gone ? t('talkSetAside') : result && result.state !== 'completed' ? t(result.state === 'stopped' ? 'talkEndedStopped' : 'talkEndedError') : '',
        result ? (result.files ? t('talkChangesCount', { count: result.files }) : t('talkNoFiles')) : '', told ? t('talkCheckLine', { text: t(told.main[0], { count: told.main[1], total: told.main[2] }) }) : ''].filter(Boolean).join(' · ');
      see.el.hidden = !result?.files; see.setLabel(t('talkSeeChange', { count: result?.files || 0 }));
      back.el.hidden = !result?.point || !result.files || talk.gone || projectOf()?.copies === 'none' || Boolean(projectOf()?.missing);
      back.setDisabled(model.isBusy(state.open?.session?.phase));
      foot.hidden = !facts.textContent && see.el.hidden && back.el.hidden;
    };
    line.fold = parts.disclose(button, panel, { onOpen: drawPanel, onChange: (open) => { if (open) drawPanel(); } });
    line.draw = (talk, force) => {
      if (line.talk === talk && !force) return;
      line.talk = talk;
      const ended = talk.gone ? 'gone' : talk.result?.state || 'none';
      if (ended !== line.look) {
        line.look = ended;
        line.el.dataset.look = ended;
        button.firstElementChild.replaceWith(kit.icon({ gone: 'code:undo', stopped: 'stop', error: 'warning', none: talk.first?.text.startsWith('/') ? 'slash' : 'message' }[ended] || 'check', { size: 14 }));
      }
      // Lines of Capiz alone, for example after going back, are no work of the agent.
      const told = talk.items.every((item) => item.kind === 'notice') ? model.shortText(talk.items[talk.items.length - 1].text, 90) : '';
      const title = talk.first ? model.shortText(talk.first.text, 90) || t('talkPointPlain') : told || t('talkOnItsOwn');
      button.querySelector('b').textContent = title;
      const state = { gone: t('talkSetAside'), stopped: t('talkEndedStopped'), error: t('talkEndedError') }[ended];
      const at = talk.items[talk.items.length - 1].at;
      button.querySelector('.hs-code-fold-note').textContent = [state, !talk.gone && talk.result?.files ? t('talkFiles', { count: talk.result.files }) : '', at ? pieces.when(at) : ''].filter(Boolean).join(' · ');
      if (line.fold.open) drawPanel();
    };
    return line;
  }

  function drawPast(talks, force) {
    const shown = talks.slice(-room);
    const keep = new Set(shown.map((talk) => talk.key));
    for (const [key, line] of lines) if (!keep.has(key)) { line.el.remove(); lines.delete(key); }
    let next = past.firstElementChild;
    for (const talk of shown) {
      let line = lines.get(talk.key);
      if (!line) { line = makeLine(); lines.set(talk.key, line); }
      line.draw(talk, force);
      if (line.el === next) next = next.nextElementSibling; else past.insertBefore(line.el, next);
    }
    past.hidden = !shown.length;
    drawOlder(talks.length > shown.length);
  }
  function drawOlder(local = pastTalks().length > room) {
    older.hidden = !local && !state.open?.older;
    olderButton.set({ busy: loading, label: t(loading ? 'talkOlderBusy' : 'talkOlder') });
  }
  async function showOlder() {
    if (pastTalks().length > room) { room += ROOM; scroll.keep(() => drawPast(pastTalks())); return true; }
    return loadOlder();
  }
  async function loadOlder() {
    const { id, items, older: more } = state.open;
    if (loading || !more || !items.length) return false;
    loading = true;
    drawOlder();
    let worked = true;
    // One request can be longer than a page of items: go on until there is one more to show.
    const whole = () => talksOf(state.open.items).filter((talk) => talk.first).length;
    const had = whole();
    try {
      for (let i = 0; i < 20 && state.open?.id === id && state.open.older && whole() === had; i += 1) await act.items({ session: id, before: state.open.items[0].id, limit: PAGE });
      room += ROOM;
    } catch (error) { worked = false; page.fail(error, { again: () => { if (state.open?.id === id) void loadOlder(); } }); }
    loading = false;
    if (state.open?.id === id) drawOlder();
    return worked;
  }

  // ---------- the newest request ----------
  const loadingNote = parts.waiting(t('talkLoading'));
  loadingNote.hidden = true;
  const empty = h('div', { class: 'hs-code-talk-empty', hidden: true }, parts.mark({ size: 52, mood: 'rest' }).el, h('h2', { text: t('talkEmptyTitle') }), h('p'));
  const body = createBody();
  const end = createEnd(ctx, { help });
  const sessionNotice = h('div', { hidden: true });
  const work = createWork(ctx);
  const goal = pieces.goal();
  const queue = pieces.queue();
  const aside = pieces.aside();
  const cloud = pieces.cloud();
  slots.top.append(cloud.el);
  const fix = parts.suggest({ label: t('talkNextFix'), glyph: 'edit', onClick: () => page.compose({ text: fixText() }) });
  const explain = parts.suggest({ label: t('talkNextExplain'), onClick: () => page.compose({ text: t('talkSayExplain') }) });
  const nextUp = h('div', { class: 'hs-code-talk-next', hidden: true }, h('h2', { class: 'hs-code-caption', text: t('talkNext') }), fix, explain);
  const now = h('div', { class: 'hs-code-view' }, ...body.els);
  const el = h('div', { class: 'hs-code-view hs-code-talk-view' }, older, past, loadingNote, empty, now, end.el, sessionNotice, work.el, slots.asks, goal.el, queue.el, aside.el, nextUp);

  let session = null;
  let followed = null;
  let shownKey = null;
  let drawn = false;
  let noticed = '';
  let timer = 0;
  let awake = false;
  let ticking = false;

  const newest = () => { const talk = followed?.talks[followed.talks.length - 1]; return talk && !talk.gone ? talk : null; };
  /** The requests before the newest one. A request whose beginning is not loaded yet waits for "Show earlier requests". */
  const pastTalks = () => { const talks = followed?.talks || []; return talks.slice(state.open?.older && !talks[0]?.first ? 1 : 0, newest() ? -1 : undefined); };
  const fixText = () => t('talkSayFix', { list: (newest()?.result?.checks || []).filter((check) => check.state === 'look').map((check) => `- ${[check.title, check.note].filter(Boolean).join(': ')}`).join('\n') });

  // Whether the project has a page to show: asked once for a finished request.
  const pages = new Map();
  function pagesOf(talk) {
    const project = state.open.session.project;
    const key = `${state.open.id}:${talk.request}`;
    if (!pages.has(key)) {
      pages.set(key, null);
      const id = state.open.id;
      act.previewFind({ project }).then((found) => {
        pages.set(key, offerOf(project, found, state.preview.path));
        if (state.open?.id !== id) return;
        drawNow();
        scroll.follow();
      }, () => {});                                                  // no button then; the side panel says what is wrong
    }
    return pages.get(key);
  }

  // Whether a version can be saved: asked once for a finished request. `saved`: it was done here.
  const gits = new Map();
  const gitKey = (talk) => `${state.open.id}:${talk.request}`;
  function gitOf(talk) {
    const key = gitKey(talk);
    if (!gits.has(key)) {
      gits.set(key, null);
      act.git({ project: state.open.session.project }).then((git) => { gits.set(key, git); redraw(key); }, () => {});      // no button then
    }
    return gits.get(key);
  }
  function redraw(key) {
    if (!state.open?.session || !newest() || gitKey(newest()) !== key) return;
    drawNow();
    scroll.follow();
  }
  /** One line of text, then git keeps the project as it is now. */
  async function saveVersion() {
    const talk = newest();
    const key = gitKey(talk);
    const { project } = state.open.session;
    // Something may have been saved or changed since the button came.
    try { gits.set(key, await act.git({ project })); } catch (error) { page.fail(error); return; }
    const isFirst = gits.get(key).state === 'none';
    if (!isFirst && !gits.get(key).files) { redraw(key); return; }
    const before = gits.get(key).versions?.[0]?.id;
    const input = kit.textInput({ value: model.shortText(talk.first?.text, 72) });
    input.el.maxLength = 200;
    const field = kit.field({ label: t('talkVersionLabel'), help: isFirst ? t('talkVersionFirst') : t('talkVersionHelp', { count: gits.get(key).files }), control: input });
    const done = await kit.sheet({
      title: t('talkVersionTitle'), size: 'small', body: field,
      actions: [{ id: 'cancel', label: t('talkVersionCancel'), kind: 'cancel' }, { id: 'save', label: t('talkVersionSave'), kind: 'primary' }],
      onAction: async (what, sheet) => {
        if (what !== 'save') return true;
        const text = input.value.trim();
        if (!text) { field.setError(t('talkVersionEmpty')); input.focus(); return false; }
        // Return in the field is no click, and saving needs one: the next Return is on the button.
        if (document.activeElement === input.el) { sheet.button('save').el.focus(); return false; }
        try { const git = await act[isFirst ? 'gitBegin' : 'gitSave']({ project, text }); gits.set(key, { ...git, saved: git.versions?.[0]?.id !== before }); return true; } catch (error) { page.fail(error); return false; }
      },
    }).result;
    if (done !== 'save') return;
    redraw(key);
    if (gits.get(key).saved) end.stamp();
  }

  /** New parts come up softly, but not when the page opens. */
  function rise(node) {
    if (!drawn || parts.still || !awake) return;
    node.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: EASE });
  }

  let wasKind = '';
  function drawNow() {
    const { open } = state;
    const { phase } = open.session;
    const talk = newest();
    const project = projectOf();
    const done = talk ? workOf(talk) : null;
    // "Starting" also happens while the person types the first letters: that is not a request yet.
    const busy = model.isBusy(phase) && !(phase === 'starting' && (!talk || talk.result));
    const working = busy && !(phase === 'wrapping' && talk?.result);
    const running = working && Boolean(talk) && !talk.result;
    const kind = running && phase !== 'broken' ? '' : endOf(talk || followed.talks[followed.talks.length - 1], { phase, work: done || undefined });
    const failure = phase === 'broken' ? open.session.error : '';
    const copies = project?.copies !== 'none';
    const failed = talk?.items.some((item) => item.kind === 'notice' && item.code === 'copy_failed');

    now.hidden = !talk;
    if (talk) {
      const skip = new Set(talk.items.filter((item) => item.kind === 'notice' && ((kind === 'error' && item === done.failed) || (failure && item.code === failure))).map((item) => item.id));
      const hasCopy = copies && !failed && !project?.missing && (talk.result ? talk.result.point : model.isBusy(phase) && !NO_COPY_YET.has(phase));
      body.update(talk, done, {
        running, moves: drawn && awake, broken: kind === 'broken', timed: kind === 'done' || kind === 'small' || kind === 'stopped', skip, help: !busy, helped: kind === 'stopped' || kind === 'broken' ? new Set(['carry-on']) : null,
        answer: kind === 'done' ? null : done.answer, own: kind === 'small' && talk.result.files > 0,
        copy: hasCopy ? 'yes' : !copies && talk.first ? 'none' : '', copyWhy: copies ? '' : page.errorText(project.copiesWhy || 'copies_none').text,
      });
    }
    end.update(kind, {
      talk, work: done, busy: model.isBusy(phase), usable: !project?.missing, canBack: copies && !project?.missing, side: state.ui.side,
      pages: kind === 'done' && !project?.missing ? pagesOf(talk) : null, git: kind === 'done' && !project?.missing ? gitOf(talk) : null, firstGone: firstGone(),
    });
    work.el.hidden = !working;
    if (working) work.update(open, talk);
    ticking = working;
    clock();
    slots.asks.hidden = !open.asks.length;                           // else its empty place would make a gap
    drawSessionNotice(open, talk, kind);
    const look = model.countChecks(talk?.result?.checks).look;
    const next = !busy && !open.asks.length && (kind === 'done' || kind === 'small') && !project?.missing;
    fix.hidden = !look;
    explain.hidden = !talk?.result?.files;
    nextUp.hidden = !next || (fix.hidden && explain.hidden);
    empty.hidden = Boolean(talk) || followed.talks.length > 0 || working || kind !== '';
    el.classList.toggle('is-empty', !empty.hidden);
    if (!empty.hidden) empty.lastElementChild.textContent = t(copies && !project?.missing ? 'talkEmptyText' : 'talkEmptyTextPlain');
    if (talk && talk.key !== shownKey) { shownKey = talk.key; rise(now); }
    if (kind && kind !== wasKind) rise(end.el);
    wasKind = kind;
  }
  /** The request the project went back to: the first of the set-aside ones at the end. */
  function firstGone() {
    const talks = followed?.talks || [];
    let at = talks.length;
    while (at > 0 && talks[at - 1].gone) at -= 1;
    return talks[at] || null;
  }
  /** Something is wrong with the conversation as a whole and no notice says so: the folder is gone, or the session has an error. */
  function drawSessionNotice(open, talk, kind) {
    const code = projectOf()?.missing ? 'folder_gone' : kind !== 'broken' && open.session.phase !== 'broken' ? open.session.error || '' : '';
    const known = code && code !== 'folder_gone' && talk?.items.some((item) => item.kind === 'notice' && item.code === code);
    const next = known ? '' : code;
    if (next === noticed) return;
    noticed = next;
    sessionNotice.hidden = !next;
    sessionNotice.replaceChildren(...(next ? [pieces.notice({ id: 'session', kind: 'notice', level: 'warn', code: next }).el] : []));
  }

  // The clock of the working card. It rests while the page is hidden.
  function clock() {
    if (awake && ticking) { if (!timer) timer = setInterval(() => work.tick(), 1000); } else { clearInterval(timer); timer = 0; }
  }

  function forget() {
    session = null; followed = null; shownKey = null; drawn = false; noticed = ''; wasKind = ''; room = ROOM; ticking = false;
    slots.asks.hidden = true;
    lines.clear(); past.replaceChildren(); end.update('', {}); work.stop(); if (awake) work.start(); ctx.shots.forget(); sessionNotice.replaceChildren(); sessionNotice.hidden = true;
    clock();
  }

  function update(now_, change) {
    const { open } = state;
    if (open?.id !== session) { forget(); session = open?.id ?? null; }
    cloud.update(open?.session?.cloud);
    // Chosen, but its content is still on the way.
    loadingNote.hidden = !open?.loading;
    if (!open?.session || open.loading) {
      for (const node of el.children) if (node !== loadingNote) node.hidden = true;
      el.classList.add('is-empty');
      followed = null; drawn = false; noticed = '';
      return;
    }
    const items = !followed || change.has('open', 'items', 'text', 'out');
    if (items) {
      const before = followed;
      followed = followTalks(before, open.items, change.all ? null : change.items);
      const all = change.has('open', 'session');
      const same = before && before.talks.length === followed.talks.length && before.talks.at(-2) === followed.talks.at(-2) && before.talks.at(-1)?.gone === followed.talks.at(-1)?.gone;
      if (!same || all) {
        // Older requests came in at the top: what the person reads stays where it is.
        if (before && before.first !== followed.first) scroll.keep(() => drawPast(pastTalks(), all)); else drawPast(pastTalks(), all);
      }
    } else if (change.has('session')) drawPast(pastTalks(), true);
    if (items || change.has('session', 'live', 'asks', 'projects', 'preview', 'ui')) drawNow();
    const fresh = !drawn;
    if (fresh || change.has('open', 'live')) { queue.update(open.live.queue || [], open.id); goal.update(open.live.goal, open.id); }
    if (fresh || change.has('open', 'aside', 'session')) aside.update(open.aside, open.id, model.isBusy(open.session.phase));
    drawn = true;
  }

  const pictures = () => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); });
  /** Opens request `n` and brings it to the top; gets older items until it is there. */
  async function reveal(n) {
    const id = state.open?.id;
    const find = () => followed?.talks.find((talk, i) => talk.request === n && (i > 0 || talk.first || !state.open.older));
    for (let i = 0; i < 100 && id && state.open?.id === id && !find() && state.open.older; i += 1) {
      if (!await loadOlder()) return;
      await pictures();
    }
    const talk = state.open?.id === id ? find() : null;
    if (!talk) return;
    let target = now;
    if (talk !== newest()) {
      const at = pastTalks().indexOf(talk);
      if (pastTalks().length - at > room) { room = pastTalks().length - at; drawPast(pastTalks()); }
      const line = lines.get(talk.key);
      line.fold.set(true);
      line.draw(talk, true);
      target = line.el;
      target.querySelector('button')?.focus({ preventScroll: true });
    }
    // Lines get their real height only when they come into view, so the place is corrected for a few pictures.
    for (let i = 0; i < 5; i += 1) {
      const from = scroll.el.scrollTop;
      const off = target.getBoundingClientRect().top - scroll.el.getBoundingClientRect().top - 16;
      if (Math.abs(off) >= 1) scroll.el.scrollTop += off;
      if (i && Math.abs(scroll.el.scrollTop - from) < 1) return;
      await pictures();
    }
  }

  return {
    el, update, reveal,
    show() { awake = true; clock(); work.start(); ctx.shots.start(); },
    hide() { awake = false; clock(); work.stop(); ctx.shots.stop(); },
  };
}
