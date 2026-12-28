// Capiz › Code: the checks (CODE-PLAN.md 6.6). Capiz runs them itself; what the model says about its work never appears here
// as a check. Three answers only: passed, needs a look, not checked. "Ask to fix it" puts the result into the message field;
// the person sends it. Checks that run code of the project wait for a click.

import { mergeChecks, shownRequest, splitChecks, splitNote } from './side-model.mjs';

const TILE = { ok: ['check', 'sideCheckOk'], look: ['warning', 'sideCheckLook'], skipped: ['minus', 'sideCheckSkipped'], running: ['', 'sideCheckRunning'] };

export function createChecks(ctx, tools) {
  const { kit, h, t, parts, act, page, model } = ctx;
  const body = h('div', { class: 'hs-code-side-scroll' });
  const often = kit.checkbox({ label: t('sideAuto'), checked: true, onChange: (on) => { act.prefsSet({ checksAuto: on }).catch((error) => { often.set(!on); page.fail(error); }); } });
  const el = tools.pane('checks', body, h('div', { class: 'hs-code-side-foot' }, often.el));
  const openNotes = new Set();
  const answered = new Map();          // "session:request" → the last answer of checks.run
  const at = new Map();                // "session:request" → when they were run again
  let rows = { at: '', seen: false, checks: new Map() };     // the checks of the request on show, by id; seen: they were drawn before
  let asking = '';                     // '' | 'all' | the id of the one that was just started
  let wasRunning = '';
  let now = null;
  let drawn = '';

  async function run(id = '') {
    const { session } = now.open;
    const key = `${session.id}:${shownRequest(now.open, now.ui.side.request).request}`;
    asking = id || 'all';
    draw();
    try {
      const answer = await act.checksRun(id ? { session: session.id, ids: [id] } : { session: session.id });
      answered.set(key, mergeChecks(answer?.checks, answered.get(key)));
    } catch (error) { page.fail(error, { again: () => void run(id) }); }
    asking = '';
    draw();
  }

  function row(check, { fixed, click }) {
    const { line, more } = splitNote(check.note);
    const [glyph, word] = TILE[check.state] || TILE.skipped;
    const waits = click && check.state === 'skipped';
    const busy = check.state === 'running' || asking === check.id;
    const key = JSON.stringify([check, fixed, click, busy, click && Boolean(asking)]);
    const known = rows.checks.get(check.id);
    if (known?.key === key) return known.item;                     // the same element: a movement or an open part in it goes on
    const tile = h('span', { class: ['hs-code-side-tile', `is-${busy ? 'running' : check.state}`] }, busy ? kit.spinner({ size: 12 }) : kit.icon(glyph, { size: 14 }), h('span', { class: 'hs-code-unseen', text: t(busy ? 'sideCheckRunning' : waits ? 'sideRunNote' : word) }));
    const title = kit.cleanText(check.title, 160);
    const text = h('div', { class: 'hs-code-side-text' }, h('b', { text: title }), busy ? h('small', { text: t('sideCheckRunning') }) : line ? h('small', { text: line }) : waits ? h('small', { text: t('sideRunNote') }) : null);
    const actions = [];
    let panel = null;
    if (more && !busy) {
      panel = parts.plain(more);
      const fold = kit.button({ label: t('sideMoreOutput'), icon: 'chevron-right', kind: 'plain', size: 'small', className: 'hs-code-side-code' });
      parts.disclose(fold.el, panel, { open: openNotes.has(check.id), onChange: (open) => { if (open) openNotes.add(check.id); else openNotes.delete(check.id); } });
      actions.push(fold);
    }
    if (check.state === 'look' && !fixed && !busy) {
      const note = more || line;
      actions.unshift(kit.button({ label: t('sideFix'), size: 'small', onClick: () => tools.tell({ text: note ? t('sideFixNote', { title, note }) : t('sideFixText', { title }), append: true }) }));
    }
    const start = click && !fixed ? kit.button({ label: t(waits ? 'sideRun' : 'sideRunAgain'), size: 'small', disabled: busy || Boolean(asking), ariaLabel: t('sideRunNamed', { title }), onClick: () => void run(check.id) }) : null;
    const item = h('li', { class: 'hs-code-side-check' }, h('div', { class: 'hs-code-side-row' }, tile, text, start),
      actions.length ? h('div', { class: 'hs-code-side-more-of' }, h('div', { class: 'hs-code-actions' }, ...actions), panel) : null);
    const answer = !busy && check.state !== 'skipped';
    rows.checks.set(check.id, { key, item, tile, answer, news: answer && !known?.answer });
    return item;
  }
  /** Answers that came while the person watches are ticked off one after the other. */
  function tick() {
    let turn = 0;
    for (const entry of rows.checks.values()) {
      if (entry.news && rows.seen) { parts.rise(entry.tile, turn); turn += 1; }
      entry.news = false;
    }
  }

  function headline(checks) {
    const count = model.countChecks(checks);
    if (count.running) return [t('sideChecking'), t('sideCheckingText', { done: count.total - count.running, count: count.total })];
    if (count.ok === count.total) return [t('sideAllPassed', { count: count.ok }), t('sideOwnWord')];
    const told = [count.ok ? t('sidePassed', { count: count.ok }) : '', count.look ? t('sideLook', { count: count.look }) : '', count.skipped ? t('sideSkipped', { count: count.skipped }) : ''].filter(Boolean);
    return [told.join(', '), t('sideOwnWord')];
  }

  function draw() {
    if (!now || el.hidden) return;
    const { open } = now;
    if (!open?.session) { body.replaceChildren(); drawn = ''; return; }
    const about = shownRequest(open, now.ui.side.request);
    const id = `${open.session.id}:${about.request}`;
    const checks = about.result ? mergeChecks(about.result.checks, answered.get(id)) : [];
    const running = checks.some((check) => check.state === 'running');
    if (running) wasRunning = id;
    else if (wasRunning === id) { wasRunning = ''; at.set(id, Date.now()); }
    const auto = now.prefs.checksAuto !== false;
    often.set(auto);
    const key = JSON.stringify([id, about.running, about.older, about.gone, about.result?.state, checks, auto, asking, at.get(id)]);
    if (rows.at !== id) rows = { at: id, seen: false, checks: new Map() };
    if (key !== drawn) {
      drawn = key;
      tools.redraw(body, () => body.replaceChildren(...content({ about, checks, running, auto, time: at.get(id) || about.result?.at })));
      tick();
    }
    rows.seen = true;
  }
  function content({ about, checks, running, auto, time }) {
    const { result, older, gone } = about;
    const again = (label) => kit.button({ label, icon: 'refresh', size: 'small', disabled: running || Boolean(asking), busy: asking === 'all', onClick: () => void run() });
    if (!result) return [tools.empty({ glyph: 'code:checked', title: t('sideNotYet'), text: t('sideNotYetText') })];
    const fixed = older || gone;
    const newest = older ? kit.button({ label: t('sideShowNewest'), size: 'small', kind: 'plain', onClick: () => page.openSide('checks') }) : null;
    const note = gone ? tools.banner({ tone: 'warn', glyph: 'code:undo', text: t('sideChecksGone'), action: newest }) : older ? tools.banner({ glyph: 'code:copies', text: t('sideChecksOlder'), action: newest }) : null;
    const { own, onClick } = splitChecks(checks);
    const ran = [...own, ...onClick.filter((check) => check.state !== 'skipped')];
    const [title, text] = ran.length ? headline(ran) : result.state !== 'completed' ? [t('sideNotFinished'), t('sideNotFinishedText')] : !auto ? [t('sideNotAuto'), t('sideNotAutoText')] : [t('sideNoChecks'), t('sideNoChecksText')];
    if (!checks.length) return [note, tools.empty({ glyph: 'code:checked', title, text, actions: fixed ? [] : [again(t('sideCheckNow'))] })].filter(Boolean);
    const list = (some, click) => h('ul', { class: 'hs-code-side-list' }, ...some.map((check) => row(check, { fixed, click })));
    return [
      note, tools.head(title, text),
      own.length ? list(own, false) : null,
      onClick.length ? h('div', { class: 'hs-code-side-group' }, h('h3', { class: 'hs-code-caption', text: t('sideOnClick') }), h('p', { text: t('sideOnClickText') }), list(onClick, true)) : null,
      fixed ? null : h('div', { class: 'hs-code-side-checks-foot' }, again(t(own.length ? 'sideCheckAgain' : 'sideCheckNow')), own.length && !running ? h('small', { text: t('sideCheckedAt', { time: tools.when(time) }) }) : null),
    ].filter(Boolean);
  }

  return {
    el,
    update(state, change) {
      now = state;
      if (change.has('ui', 'open', 'items', 'session', 'prefs')) draw();
    },
    leave() { rows.seen = false; },
    hide() { rows.seen = false; },
  };
}
