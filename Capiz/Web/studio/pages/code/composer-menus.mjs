// Capiz › Code: the composer's menus: project, model and thinking, how much to ask, when it goes in, limit, adding.
// They are the kit's popovers, moved so that they stand on the composer's upper edge: they never cover what is being typed.

import { levelsOf, roomLeft, tooSmall } from './composer-logic.mjs';
import { MODES } from './model.mjs';

export const MODE_ICONS = Object.freeze({ 'ask-first': 'code:hand', 'ask-commands': 'terminal', 'full-speed': 'bolt' });
export const WHEN_ICONS = Object.freeze({ now: 'queue', after: 'clock', side: 'message' });
export const LIMITS_OF_USE = Object.freeze({ none: 0, short: 100_000, long: 1_000_000 });
const GAP = 7;
const EDGE = 8;

/** card: the composer. facts(): what is chosen now (see composer.mjs). do: what a choice does. */
export function createMenus(ctx, { card, facts, does }) {
  const { h, t, kit, fmt, parts } = ctx;
  let now = null;                          // { name, handle, root, draw, button, end, said }

  /** Over the composer, its side in line with the button (`end`: with the button's right side). */
  function dock() {
    if (!now) return;
    const { handle, button, end } = now;
    const box = card.getBoundingClientRect();
    handle.body.style.maxHeight = `${Math.max(140, Math.round(box.top - GAP - EDGE - 12))}px`;
    handle.reposition();
    handle.el.style.translate = 'none';
    const pop = handle.el.getBoundingClientRect();
    const from = button.getBoundingClientRect();
    const right = Math.min(innerWidth - EDGE, box.right) - pop.width;
    const left = Math.max(Math.min(end ? from.right - pop.width : from.left - 8, right), Math.min(box.left, right), EDGE);
    handle.el.style.translate = `${Math.round(left - pop.left)}px ${Math.round(box.top - GAP - pop.bottom)}px`;
  }
  let frame = 0;
  const again = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { frame = requestAnimationFrame(dock); }); };

  /** Up, down, Home and End go from row to row; a letter jumps to the next row that starts with it, as in the Mac's menus. */
  function keys(event) {
    const rows = [...now.root.querySelectorAll('.hs-code-menu-row:not(:disabled)')];
    if (!rows.length || event.metaKey || event.ctrlKey || event.altKey) return;
    const at = rows.indexOf(document.activeElement);
    let next = -1;
    if (event.key === 'ArrowDown') next = (at + 1) % rows.length;
    else if (event.key === 'ArrowUp') next = (at < 0 ? rows.length : at + rows.length) - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = rows.length - 1;
    else if (/^\p{L}$/u.test(event.key)) next = rows.findIndex((_, i) => rows[(at + 1 + i) % rows.length].textContent.trim().toLowerCase().startsWith(event.key.toLowerCase()));
    if (next < 0) return;
    if (/^\p{L}$/u.test(event.key)) next = (at + 1 + next) % rows.length;
    event.preventDefault();
    rows[next % rows.length].focus();
  }

  function show(name, button, { width, label, draw, end = false }) {
    if (now) { const same = now.name === name; now.handle.close(); if (same) return; }
    const root = h('div', { class: ['hs-code-pop', 'hs-code-comp-menu', `is-${name}`], on: { keydown: keys } });
    root.append(...draw().filter(Boolean));
    button.setAttribute('aria-expanded', 'true');
    const handle = kit.popover({
      anchor: button, content: root, placement: 'top', width: Math.min(width, card.clientWidth), label,
      onClose: () => { button.setAttribute('aria-expanded', 'false'); removeEventListener('resize', again); cancelAnimationFrame(frame); now = null; },
    });
    handle.el.firstElementChild.hidden = true;                            // no arrow: the menu stands on the composer
    handle.body.style.margin = '-7px';                                    // the menu's own edge is 5 px; the scrolling part has to be as large
    now = { name, handle, root, draw, button, end, said: modelsAsText() };
    dock();
    addEventListener('resize', again);
    setTimeout(() => {
      const chosen = root.querySelector('[aria-checked="true"]:not(:disabled)');
      chosen?.focus({ preventScroll: true });
      chosen?.scrollIntoView({ block: 'nearest' });
    }, 0);
  }
  function close() { now?.handle.close(); }
  /** Draws the open menu again when something it shows has changed. `news`: only if there are other models, or something else about them. */
  function redraw({ news = false } = {}) {
    if (!now) return;
    const { root, draw, handle } = now;
    if (news) {
      // While oMLX is looked for it can have no models for a moment: the menu keeps what it shows until the answer is here.
      if (asking && !facts().models.length) return;
      if (now.said === modelsAsText()) return;
    }
    now.said = modelsAsText();
    const top = [handle.body, root.querySelector('.hs-code-comp-many')].map((el) => el?.scrollTop || 0);
    const inside = root.contains(document.activeElement);
    kit.keepFocus(root, () => root.replaceChildren(...draw().filter(Boolean)));
    // The row with the focus is gone: go on in the menu, never at the top of the page.
    if (inside && !root.contains(document.activeElement)) (root.querySelector('[aria-checked="true"]:not(:disabled)') ?? root.querySelector('button:not(:disabled)') ?? handle.el).focus({ preventScroll: true });
    [handle.body, root.querySelector('.hs-code-comp-many')].forEach((el, i) => { if (el) el.scrollTop = top[i]; });
    dock();
  }

  // ---------- asking oMLX again ----------
  let asking = false;
  const modelsAsText = () => JSON.stringify(facts().models);
  /** Each time the menu of models opens: oMLX may have others by now. Never two questions at once, and one without an answer changes nothing here. */
  async function askAgain() {
    if (asking || does.rests()) return;
    asking = true;
    try { await does.look(); } catch { /* what is wrong with oMLX stands in the composer */ }
    asking = false;
    if (now?.name === 'model') redraw({ news: true });
  }

  const head = (text) => parts.menuHead(text);
  const note = (text) => h('p', { class: 'hs-code-menu-note', text });
  /** Many rows scroll by themselves, so that what stands under them stays in reach. */
  const group = (label, rows) => h('div', { class: rows.length > 6 ? 'hs-code-comp-many' : '', role: 'radiogroup', aria: { label } }, ...rows);

  // ---------- Project ----------
  /** asking: Return was pressed without a project; choosing one sends the request. */
  const projectRows = (asking) => () => {
    const { projects, project, session } = facts();
    const label = t(asking ? 'composerProjectAsk' : 'composerProjectHead');
    const list = [...projects].sort((a, b) => b.updated - a.updated);
    return [
      head(label),
      list.length ? group(label, list.map((entry) => parts.menuRow({
        glyph: 'folder', title: kit.cleanText(entry.name, 80), sub: entry.missing ? t('headPlaceGone') : kit.cleanText(entry.place, 120), checked: entry.id === project?.id, disabled: entry.missing,
        onClick: () => { close(); does.project(entry.id); },
      }))) : note(t('composerProjectEmpty')),
      parts.menuLine(),
      session && project && !project.missing ? parts.menuRow({ glyph: 'plus', title: t('composerProjectNew'), onClick: () => { close(); does.fresh(project.id); } }) : null,
      parts.menuRow({ glyph: 'code:folder-plus', title: t('composerProjectFolder'), sub: t('composerProjectFolderSub'), onClick: () => { close(); does.folder(); } }),
      asking ? note(t('composerProjectAskNote')) : null,
    ];
  };

  // ---------- Model, thinking, room ----------
  const modelHead = () => { const { engine } = facts(); return engine ? t('composerModelHeadOther', { engine }) : t('composerModelHead'); };
  const modelRows = () => {
    const { models, thinking, busy, context, idle, engine, cloud, onlyMac, ...now } = facts();
    const model = cloud ? null : now.model;                                 // another one answers, so none of these is in use
    const label = modelHead();
    const waits = engine || does.rests();                                    // nothing loads it before there is a request
    const levels = levelsOf(model);
    const room = roomLeft(context);
    const seg = levels.length ? kit.segmented({
      items: levels.map((id) => ({ id, title: t(`composerThink_${id}`), disabled: busy })), value: thinking, role: 'radiogroup', ariaLabel: t('composerThinkHead'),
      onChange: (id) => { does.thinking(id); },
    }) : null;
    const bar = h('div', { class: 'hs-code-comp-bar', attrs: { 'aria-hidden': 'true' } }, h('i'));
    if (room !== null) bar.style.setProperty('--room', String(room));
    return [
      ...(cloud ? [h('p', { class: 'hs-code-menu-note hs-code-comp-cloud' }, kit.icon('globe', { size: 14 }), h('span', { text: t(busy ? 'composerCloudBusy' : 'composerCloudNote', { model: cloud }) })), parts.menuLine()] : []),
      head(label),
      models.length ? group(label, models.map((entry) => {
        const row = parts.menuRow({
          glyph: 'code:chip', title: kit.cleanText(entry.name || entry.id, 90), checked: entry.id === model?.id, disabled: busy,
          sub: [t(entry.loading ? 'composerModelLoading' : entry.loaded ? 'composerModelLoaded' : waits ? 'composerModelRestsLater' : 'composerModelRests'), entry.sees ? t('composerModelSees') : '', tooSmall(entry, engine) ? t('composerModelSmall') : ''].filter(Boolean).join(' · '),
          onClick: () => { if (entry.id !== model?.id || (!entry.loaded && !waits)) does.model(entry); },
        });
        row.dataset.key = entry.id;                                        // the focus finds its row again, also when its second line changed
        return row;
      })) : note(engine ? t('composerEngineNone', { engine }) : t('composerNoModels')),
      busy && !cloud ? note(t('composerModelBusy')) : null,
      onlyMac && !cloud ? note(t('composerOnlyMacNote')) : null,
      ...(seg ? [parts.menuLine(), head(t('composerThinkHead')), h('div', { class: 'hs-code-comp-think' }, seg.el, h('p', { text: levels.includes(thinking) ? t(`composerThinkHelp_${thinking}`) : '' }))] : []),
      ...(room === null ? [] : [parts.menuLine(), h('div', { class: 'hs-code-comp-room' },
        h('p', null, h('span', { text: t('composerRoom') }), h('b', { text: fmt.pct(room / 100) })), bar,
        idle && room < 100 ? kit.button({ label: t('composerRoomTidy'), kind: 'plain', size: 'small', onClick: () => { close(); does.tidy(); } }).el : null)]),
    ];
  };

  // ---------- How much to ask ----------
  const modeRows = () => {
    const { mode, project, waiting } = facts();
    return [
      head(t('composerModeHead')),
      group(t('composerModeHead'), MODES.map((id) => parts.menuRow({
        glyph: MODE_ICONS[id], title: t(`composerMode_${id}`), checked: id === mode,
        sub: id === 'full-speed' && project?.copies === 'none' ? t('composerModeFullNoCopies') : t(`composerModeAbout_${id}`),
        onClick: () => { close(); if (id !== mode) does.mode(id); },
      }))),
      project?.copies === 'none' ? null : note(t('composerModeNote')),
      waiting ? note(t('composerModeOpenAsk')) : null,
    ];
  };

  // ---------- When it goes in, how much a goal may use, adding ----------
  const whenRows = () => [
    head(t('composerWhenHead')),
    group(t('composerWhenHead'), Object.keys(WHEN_ICONS).map((id) => parts.menuRow({
      glyph: WHEN_ICONS[id], title: t(`composerWhen_${id}`), sub: t(`composerWhenAbout_${id}`), checked: id === facts().when, onClick: () => { close(); does.when(id); },
    }))),
  ];
  const limitRows = () => [
    head(t('composerLimitHead')),
    group(t('composerLimitHead'), Object.keys(LIMITS_OF_USE).map((id) => parts.menuRow({
      glyph: id === 'none' ? 'code:goal' : 'clock', title: t(`composerLimit_${id}`), sub: t(`composerLimitAbout_${id}`), checked: id === facts().limit, onClick: () => { close(); does.limit(id); },
    }))),
    note(t('composerLimitNote')),
  ];
  const addRows = () => {
    const { session } = facts();
    return [
      parts.menuRow({ glyph: 'paperclip', title: t('composerAddFile'), sub: t(session ? 'composerAddFileSub' : 'composerAddFileLater'), disabled: !session, onClick: () => { close(); does.file(); } }),
      session ? parts.menuRow({ glyph: 'code:point', title: t('composerPoint'), sub: t('composerPointSub'), onClick: () => { close(); does.point(true); } }) : null,
      note(t('composerAddPaste')),
    ];
  };

  return {
    close, redraw,
    get open() { return now?.name || ''; },
    project: (button, { asking = false } = {}) => show('project', button, { width: 300, label: t(asking ? 'composerProjectAsk' : 'composerProjectHead'), draw: projectRows(asking) }),
    model: (button) => { show('model', button, { width: 296, label: modelHead(), draw: modelRows }); if (now) void askAgain(); },
    mode: (button) => show('mode', button, { width: 316, label: t('composerModeHead'), draw: modeRows }),
    when: (button) => show('when', button, { width: 280, label: t('composerWhenHead'), draw: whenRows, end: true }),
    limit: (button) => show('limit', button, { width: 280, label: t('composerLimitHead'), draw: limitRows }),
    add: (button) => show('add', button, { width: 280, label: t('composerAdd'), draw: addRows }),
  };
}
