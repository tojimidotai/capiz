// Capiz › Code: how a request ends. The titles are fixed ("Finished", "Stopped", "It ran into a problem"); what the agent
// says about its work stands under "In its own words", what Capiz checked itself stands in its own tile. Forms:
//   done: card with tiles · small: one line, the answer stands above it · stopped, error, broken, back: card with what helps.

import { checkWords, helpOf, workOf } from './talk-model.mjs';
import { createProse } from './talk-prose.mjs';

/** help: { carryOn(button), undo(button), button(does, code, look) } from talk.mjs: what the buttons do. */
export function createEnd(ctx, { help }) {
  const { kit, h, t, fmt, parts, act, page, state } = ctx;
  const el = h('div', { class: 'hs-code-view hs-code-talk-end' });
  let form = null;                                                   // { kind, key, update(data) }
  const words = ([key, count, total]) => t(key, { count, total });
  const time = (result) => (result?.ms >= 1000 ? fmt.duration(result.ms / 1000) : '');

  const hero = (mood, title, text = '', glyph = '') => {
    const sub = h('p', { text, hidden: !text });
    return { el: h('div', { class: 'hs-code-hero' }, parts.mark({ size: 52, mood, glyph }).el, h('div', null, h('h2', { text: title }), sub)), sub };
  };
  const backButton = (talk, { short = false } = {}) => kit.button({ label: t(short ? 'talkGoBackShort' : 'talkGoBack'), icon: 'code:undo', onClick: () => page.goBack(talk.request) });
  const changesButton = (talk, count) => kit.button({ label: t('talkSeeChange', { count }), onClick: () => page.openSide('changes', { request: talk.request }) });

  /** "Show details": omp's own words, as plain text. `get` may fetch them. */
  function detailsOf(get) {
    const button = kit.button({ label: t('talkShowDetails'), kind: 'plain', className: 'hs-code-talk-quiet' });
    const box = h('div', { class: 'hs-code-talk-details' });
    async function load() {
      const ready = get();
      if (typeof ready === 'string') { box.replaceChildren(parts.plain(ready)); return; }
      box.replaceChildren(parts.waiting(t('talkDetailsBusy')));
      try {
        const { text = '', cut = false } = await ready;
        box.replaceChildren(...(text.trim() ? [parts.plain(text), cut ? h('p', { class: 'hs-code-talk-out-note', text: t('talkStepCut') }) : null].filter(Boolean) : [parts.nothing({ text: t('talkDetailsNone') })]));
      } catch (error) { box.replaceChildren(parts.failed(page.errorText(error), () => { void load(); })); }
    }
    parts.disclose(button.el, box, { onOpen: () => { void load(); }, onChange: (open) => button.setLabel(t(open ? 'talkHideDetails' : 'talkShowDetails')) });
    return { button: button.el, box };
  }

  // ---------- Finished ----------
  function doneCard(talk) {
    const own = createProse(ctx, { className: 'is-quiet' });
    const more = kit.button({ label: '', kind: 'plain', size: 'small', className: 'hs-code-talk-quiet', onClick: () => { whole = !whole; drawWords(); } });
    const said = h('div', { class: 'hs-code-talk-said-box' }, h('p', { class: 'hs-code-caption', text: t('talkOwnWords') }), own.el, more.el);
    let whole = false;
    let result = talk.result;
    let answer = null;
    function drawWords() {
      const summary = result.summary.trim() || answer?.text.trim() || '';
      const longer = Boolean(answer) && answer.text.trim() !== summary;
      own.set({ id: whole ? 'all' : 'short', text: (whole && longer ? answer.text : summary) || t('talkNoAnswer'), done: true });
      more.el.hidden = !longer;
      more.el.setAttribute('aria-expanded', String(whole));
      more.setLabel(t(whole ? 'talkWholeLess' : 'talkWhole'));
    }
    const tile = (glyph, title, tab) => {
      const main = h('b');
      const sub = h('small');
      return { main, sub, tab, el: h('button', { class: 'hs-code-tile', on: { click: () => page.openSide(tab, { request: talk.request }) } }, h('span', null, kit.icon(glyph, { size: 13 }), h('span', { text: title }), kit.icon('chevron-right', { size: 9 })), main, sub) };
    };
    const changes = tile('code:diff', t('talkChanges'), 'changes');
    const checks = tile('code:checked', t('talkChecks'), 'checks');
    const top = hero('done', t('talkDone'));
    const show = kit.button({ label: '', kind: 'primary', onClick: () => pageButton.run() });
    const pageButton = { run() {} };
    const back = backButton(talk);
    const actions = h('div', { class: 'hs-code-actions' }, show.el, back.el);
    const card = h('article', { class: 'hs-code-card hs-code-talk-done', dataset: { tone: 'done' }, aria: { label: t('talkDone') } }, top.el, said, h('div', { class: 'hs-code-tiles' }, changes.el, checks.el), actions);
    return {
      els: [card],
      update({ talk: now, work, pages, side, busy, canBack }) {
        result = now.result; answer = work.answer;
        top.sub.textContent = time(result) ? t('talkAfterTime', { time: time(result) }) : ''; top.sub.hidden = !top.sub.textContent;
        drawWords();
        changes.main.textContent = t('talkChangesCount', { count: result.files });
        changes.sub.textContent = t('talkChangesHint');
        const told = checkWords(result.checks);
        checks.main.textContent = words(told.main);
        checks.sub.textContent = told.more ? words(told.more) : '';
        checks.sub.hidden = !told.more;
        checks.sub.classList.toggle('is-warn', told.warn && told.main[0] !== 'talkChecksLook');
        checks.main.classList.toggle('is-warn', told.main[0] === 'talkChecksLook');
        for (const one of [changes, checks]) {
          const here = side.open && side.tab === one.tab && (side.request === null || side.request === now.request);
          one.el.classList.toggle('is-open', here);
          one.el.setAttribute('aria-pressed', String(here));
        }
        const live = pageButtonOf(pages, side);
        show.el.hidden = !live;
        if (live) { pageButton.run = live.run; show.set({ label: t(live.key, { name: live.name || '' }), icon: live.glyph }); }
        back.el.hidden = !result.point || !canBack;
        back.setDisabled(busy);
        actions.hidden = show.el.hidden && back.el.hidden;
      },
    };
  }
  const open = (project, path) => () => { act.open({ project, path }).catch((error) => page.fail(error)); };
  const appName = (path) => kit.cleanText(path.split('/').pop().replace(/\.app$/i, ''), 40);
  /** The page of the project: first beside the talk, and when it is there already, in the browser. A project without a page: its Mac app. */
  function pageButtonOf(pages, side) {
    if (!pages) return null;
    if (!pages.web) return { key: 'talkOpenApp', name: appName(pages.app), glyph: 'external', run: open(pages.project, pages.app) };
    if (!(side.open && side.tab === 'preview')) return { key: 'talkShowPage', glyph: 'eye', run: () => page.openSide('preview') };
    if (!pages.path) return null;
    return { key: 'talkOpenPage', glyph: 'external', run: open(pages.project, pages.path) };
  }

  // ---------- One line ----------
  function smallLine(talk) {
    const sub = h('p');
    const see = changesButton(talk, talk.result.files);
    const back = backButton(talk, { short: true });
    const card = h('article', { class: 'hs-code-talk-small', aria: { label: t('talkDone') } }, parts.mark({ size: 30, mood: 'done' }).el, h('div', null, h('h2', { text: t('talkDone') }), sub), see.el, back.el);
    return {
      els: [card],
      update({ talk: { result }, busy, canBack }) {
        const told = checkWords(result.checks);
        const checked = result.checks.length ? [words(told.main), told.more && told.more[0] !== 'talkChecksAll' ? words(told.more) : ''].filter(Boolean).join(', ') : '';
        sub.textContent = [result.files ? t('talkChangesCount', { count: result.files }) : t('talkNoFiles'), checked && t('talkCheckLine', { text: checked }), time(result)].filter(Boolean).join(' · ');
        see.el.hidden = !result.files;
        see.setLabel(t('talkSeeChange', { count: result.files }));
        back.el.hidden = !result.point || !result.files || !canBack;
        back.setDisabled(busy);
      },
    };
  }

  // ---------- Stopped, a problem, went back ----------
  function plainCard({ tone, mood, title, glyph = '' }) {
    const top = hero(mood, title, '', glyph);
    const text = h('p', { class: 'hs-code-talk-text' });
    const actions = h('div', { class: 'hs-code-actions' });
    const more = h('div', { hidden: true });
    const card = h('article', { class: 'hs-code-card hs-code-talk-plain', dataset: { tone }, aria: { label: title } }, top.el, h('div', { class: 'hs-code-card-body' }, text, actions, more));
    return { card, top, text, actions, more };
  }
  function filesText(files) { return files ? t('talkStoppedKept', { count: files }) : t('talkStoppedNothing'); }
  function stoppedCard(talk) {
    const { card, top, text, actions } = plainCard({ tone: 'rest', mood: 'rest', title: t('talkStopped') });
    const on = kit.button({ label: t('talkCarryOn'), kind: 'primary', icon: 'play', onClick: (event, button) => help.carryOn(button) });
    const see = changesButton(talk, talk.result.files);
    const back = backButton(talk);
    actions.append(on.el, see.el, back.el);
    return {
      els: [card],
      update({ talk: { result }, busy, usable, canBack }) {
        top.sub.textContent = time(result) ? t('talkAfterTime', { time: time(result) }) : ''; top.sub.hidden = !top.sub.textContent;
        text.textContent = filesText(result.files);
        on.setDisabled(busy || !usable);
        see.el.hidden = !result.files; see.setLabel(t('talkSeeChange', { count: result.files }));
        back.el.hidden = !result.point || !result.files || !canBack; back.setDisabled(busy);
      },
    };
  }
  /** error: the request ended with a problem. broken: oh-my-pi itself is gone, so its own output is behind the details. */
  function failedCard(talk, kind) {
    const notice = kind === 'error' ? workOf(talk).failed : null;
    const code = kind === 'broken' ? state.open?.session?.error || 'stopped_itself' : notice?.code || '';
    const told = code ? page.errorText(code) : { code: '', text: notice?.text ? kit.cleanText(notice.text, 300) : t('talkFailedPlain'), button: '' };
    const { card, top, text, actions, more } = plainCard({ tone: 'bad', mood: 'rest', glyph: 'warning', title: t('talkFailed') });
    top.sub.textContent = told.text; top.sub.hidden = false;
    const id = state.open?.id;
    const does = helpOf(code, page.other()) || (kind === 'broken' ? 'retry' : 'again');
    const main = help.button(does, code, { kind: 'primary', label: told.button });
    const see = talk?.result ? changesButton(talk, talk.result.files) : null;
    const back = talk?.result ? backButton(talk) : null;
    const details = kind === 'broken' ? detailsOf(() => act.output({ session: id })) : code && notice?.text ? detailsOf(() => notice.text) : null;
    actions.append(...[main?.el, see?.el, back?.el, details?.button].filter(Boolean));
    if (details) { more.append(details.box); more.hidden = false; }
    return {
      els: [card],
      update({ talk: now, busy, usable, canBack }) {
        const files = now?.result?.files || 0;
        text.textContent = now?.result ? filesText(files) : '';
        text.hidden = !now?.result;
        main?.setDisabled((busy || !usable) && !['setup', 'engine', 'projects', 'other'].includes(does));
        if (see) { see.el.hidden = !files; see.setLabel(t('talkSeeChange', { count: files })); }
        if (back) { back.el.hidden = !now?.result?.point || !files || !canBack; back.setDisabled(busy); }
      },
    };
  }
  function backCard() {
    const { card, text, actions } = plainCard({ tone: 'rest', mood: 'rest', glyph: 'code:copies', title: t('talkBack') });
    const undo = kit.button({ label: t('talkBackUndo'), kind: 'primary', icon: 'code:redo', onClick: (event, button) => help.undo(button) });
    actions.append(undo.el, kit.button({ label: t('talkBackHistory'), onClick: () => page.openSide('history') }).el);
    return {
      els: [card],
      update({ firstGone, busy }) {
        const name = kit.cleanText(firstGone?.first?.text, 80);
        text.textContent = name ? t('talkBackText', { text: name }) : t('talkBackTextPlain');
        undo.setDisabled(busy);
      },
    };
  }

  const MAKE = { done: doneCard, small: smallLine, stopped: stoppedCard, error: (talk) => failedCard(talk, 'error'), broken: (talk) => failedCard(talk, 'broken'), back: backCard };
  return {
    el,
    /** data: { talk, work, busy, usable (its folder is there), canBack, pages, side, firstGone }. A form is made once and then only changed. */
    update(kind, data) {
      const key = `${kind}:${data.talk?.key || ''}:${kind === 'broken' ? state.open?.session?.error || '' : ''}:${page.other()}`;
      if (!kind) { form = null; el.replaceChildren(); el.hidden = true; return; }
      el.hidden = false;
      if (form?.key !== key) { form = { key, ...MAKE[kind](data.talk) }; el.replaceChildren(...form.els); }
      form.update(data);
    },
  };
}
