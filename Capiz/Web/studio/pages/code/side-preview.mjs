// Capiz › Code: the page of the project, live (CODE-PLAN.md 6.5). The page itself is a second web view that lies exactly over
// an empty element of this pane (place.set); this file draws the bar above it, the line below it, and every state without a
// page: looking, choosing, nothing there, opening, did not work. Nothing of the page comes in here except its title, its
// path and the text of a part that the person pointed at. What the agent does with the page is told beside it: on its edge
// (side-draw.mjs), by the word in the bar and in the line below.

import { createEdge, createSketch } from './side-draw.mjs';
import { fileParts, findingsOf, lastWrite, pageToOpen, pageWork } from './side-model.mjs';

/** Files are often written in a row: load the page again once, a moment after the last one. */
const SETTLE_MS = 1200;
/** So long the bar says "New", and so long the line below shows what the agent's look at the page found. */
const NEW_MS = 2600;
const FOUND_MS = 9000;

export function createPreview(ctx, tools) {
  const { kit, h, t, parts, act, page, place, store, model } = ctx;

  // ---------- the bar, the place of the page, the line below ----------
  const status = parts.status({ text: t('sideLive'), tone: 'ok' });
  const pointButton = h('button', { class: 'hs-code-side-point', title: t('sidePointAbout'), aria: { pressed: 'false', label: t('sidePoint') }, on: { click: () => void point() } }, kit.icon('code:point', { size: 13 }), h('span', { text: t('sidePoint') }));
  const size = (id, glyph, label) => h('button', { class: 'hs-k-seg-item', title: label, aria: { label, pressed: 'false' }, on: { click: () => set({ size: id }) } }, kit.icon(glyph, { size: 14 }));
  const sizes = { mac: size('mac', 'code:mac', t('sideSizeMac')), phone: size('phone', 'code:phone', t('sideSizePhone')) };
  const sizeGroup = h('div', { class: 'hs-k-seg hs-code-side-sizes', role: 'group', aria: { label: t('sideSize') } }, sizes.mac, sizes.phone);
  const reload = kit.button({ icon: 'refresh', kind: 'plain', size: 'small', title: t('sideReload'), onClick: () => again() });
  const outside = kit.button({ icon: 'external', kind: 'plain', size: 'small', title: t('sideBrowser'), onClick: () => void openOutside() });
  const bar = h('div', { class: 'hs-code-side-bar' }, status.el, h('span', { class: 'hs-code-grow' }), pointButton, sizeGroup, h('span', { class: 'hs-code-side-tools' }, reload, outside));

  const web = h('div', { class: 'hs-code-side-web' }, h('p', { text: t('sideCovered') }));
  // As a phone it has a strip on top: the page's corners are round only at the bottom (place.mjs).
  const device = h('div', { class: 'hs-code-side-device' }, h('i', { class: 'hs-code-side-strip', attrs: { 'aria-hidden': 'true' } }), web);
  device.append(...createEdge(ctx));
  const stage = h('div', { class: 'hs-code-side-stage' }, device);
  const sketch = createSketch(ctx);
  const rest = h('div', { class: 'hs-code-side-scroll' });
  const footText = h('p', { role: 'status' });
  const cancel = kit.button({ label: t('sidePointStop'), size: 'small', kind: 'plain', onClick: () => void point(false) });
  const name = parts.pick({ menu: true, onClick: () => void choose() });
  name.el.setAttribute('aria-haspopup', 'menu');
  const chips = h('ul', { class: 'hs-code-side-found', tabIndex: 0, aria: { label: t('sideFound'), live: 'polite' } });
  const foot = h('div', { class: 'hs-code-side-foot' }, footText, chips, cancel, name.el);
  const el = tools.pane('preview', bar, stage, rest, foot);

  let now = null;                      // the page's state, as of the last update
  let project = null;
  let session = null;
  let owner = null;                    // the project that the open page belongs to: Preview does not say it
  let found = null;                    // { project, state: 'looking' | 'ready' | 'failed', pages, ports, error }
  let opening = null;                  // what was asked for and is not answered yet
  let asking = false;                  // the menu of pages is being made
  let closing = false;                 // the page of another project is being put away
  let openError = null;
  let written = '';                    // the last write that the page on screen already has
  let timer = 0;
  let inView = false;
  let lastPoint;
  let chosen = null;                   // the part that was just pointed at
  let work = pageWork(null);           // what the agent does with the page right now
  let building = false;                // from its first line until the page on screen has it
  let fresh = 0;                       // timer: the page has just been loaded with something new in it
  let findings = null;                 // what the agent's last look at the page found: { list, more, timer }
  let onChips = null;                  // those that are drawn
  let drawn = '';

  // The panel slides open and closed. The page would lag behind, so it is there only while its place is wholly in view.
  new IntersectionObserver(([entry]) => { inView = entry.intersectionRatio > 0.98; lay(); }, { threshold: [0, 0.5, 0.98, 1] }).observe(web);
  const lay = () => place.set(inView && !el.hidden && mode() === 'open' ? web : null);

  const folder = () => now?.projects.find((entry) => entry.id === project) || null;
  const mine = () => (now && owner === project ? now.preview : { state: 'closed', size: now?.preview.size || 'mac', point: false });

  function mode() {
    if (!project || !now) return 'none';
    if (folder()?.missing) return 'gone';
    const { state } = mine();
    if (openError) return 'failed';
    if (state === 'open' || state === 'failed') return opening ? 'opening' : state;
    if (opening || state === 'opening') return 'opening';
    if (!found || found.project !== project || found.state === 'looking') return 'looking';
    if (found.state === 'failed') return 'find-failed';
    return found.pages.length || found.ports.length ? 'choose' : 'nothing';
  }

  // ---------- commands ----------
  async function look({ quiet = false } = {}) {
    const id = project;
    if (!quiet || !found) found = { project: id, state: 'looking', pages: [], ports: [] };
    draw();
    try {
      const answer = await act.previewFind({ project: id });
      if (project !== id) return;
      found = { project: id, state: 'ready', pages: answer.pages || [], ports: answer.ports || [] };
      const remembered = await store.get(`side.page.${id}`, '').catch(() => '');
      if (project !== id) return;
      const path = pageToOpen(found, remembered);
      if (path && mine().state === 'closed' && !opening) { void open({ path }, { arrives: quiet }); return; }
    } catch (error) {
      if (project !== id) return;
      if (!quiet) found = { project: id, state: 'failed', pages: [], ports: [], error };
    }
    draw();
  }
  /** arrives: the agent has just made this page. */
  async function open(what, { arrives = false } = {}) {
    const id = project;
    opening = what;
    openError = null;
    owner = id;
    written = lastWrite(now.open);
    draw();
    try {
      await act.previewOpen({ project: id, ...what });
      if (what.path) store.set(`side.page.${id}`, what.path).catch(() => {});
      if (arrives && project === id && opening === what) isNew();
    } catch (error) { if (project === id && opening === what) openError = { what, error }; }
    if (opening === what) opening = null;
    draw();
  }
  const set = (what) => act.previewSet(what).catch((error) => { page.fail(error); });
  function again() {
    const { state, path, port } = mine();
    if (openError) { void open(openError.what); return; }
    if (state === 'failed') { void open(port ? { port } : { path }); return; }
    void set({ reload: true });
  }
  const point = (on = !mine().point) => { chosen = null; return set({ point: on }); };
  async function openOutside() {
    outside.setBusy(true);
    try { await act.open({ project, path: mine().path }); } catch (error) { page.fail(error); }
    outside.setBusy(false);
  }
  const serverName = (server) => (server.name ? t('sideServerNamed', { name: kit.cleanText(server.name, 40), port: server.port }) : t('sideServer', { port: server.port }));
  /** The small name below the page: what else there is to see, looked up at each click. */
  async function choose() {
    if (asking) return;
    asking = true;                                                                               // not `disabled`: that would lose the keyboard's place
    const id = project;
    let answer = null;
    try { answer = await act.previewFind({ project: id }); } catch (error) { page.fail(error, { again: () => void choose() }); }
    asking = false;
    if (!answer || project !== id) return;
    const { path, port } = mine();
    name.set({ expanded: true });
    await kit.showMenu([
      ...(answer.pages.length ? [{ header: true, id: 'pages', title: t('sideMenuPages') }] : []),
      ...answer.pages.slice(0, 40).map((entry) => ({ id: `p:${entry}`, title: kit.cleanText(entry, 80), checked: entry === path, onSelect: () => void open({ path: entry }) })),
      ...(answer.ports.length ? [{ separator: true }, { header: true, id: 'servers', title: t('sideMenuServers') }] : []),
      ...answer.ports.map((entry) => ({ id: `s:${entry.port}`, title: serverName(entry), checked: entry.port === port, onSelect: () => void open({ port: entry.port }) })),
      { separator: true },
      { id: 'finder', title: t('sideFinder'), onSelect: () => tools.show(id, path) },
    ], name.el);
    name.set({ expanded: false });
  }

  // ---------- what the agent does with the page ----------
  function isNew() {
    clearTimeout(fresh);
    fresh = setTimeout(() => { fresh = 0; draw(); }, NEW_MS);
    draw();
  }
  function forgetFindings() { clearTimeout(findings?.timer); findings = null; }
  function showFindings(step) {
    if (step?.state !== 'done' && step?.state !== 'failed') return;
    const { list, more } = findingsOf(step);
    if (!list.length) return;
    forgetFindings();
    const mark = { list, more, timer: 0 };
    const over = () => { if (chips.matches(':hover, :focus')) { mark.timer = setTimeout(over, FOUND_MS / 3); return; } findings = null; draw(); };       // not while it is read
    mark.timer = setTimeout(over, FOUND_MS);
    findings = mark;
  }
  /** Only what begins and ends while the person watches is shown: `work` starts empty after a time away. */
  function feel() {
    const before = work.looking;
    work = pageWork(now.open, mine().path);
    if (before && work.looking !== before) showFindings(now.open?.find(before));
    if (work.looking) forgetFindings();
    // What is written is not on screen before the page is loaded again (follow).
    building = work.building || (building && (timer !== 0 || lastWrite(now.open) !== written));
  }
  function calm() {
    stopFollowing();
    clearTimeout(fresh);
    fresh = 0;
    forgetFindings();
    work = pageWork(null);
    building = false;
    sketch.run(false);
  }

  // ---------- drawing ----------
  function choices() {
    const list = h('ul', { class: 'hs-code-side-list' });
    const row = (glyph, title, text, what) => h('li', null, h('button', { class: 'hs-code-side-row', on: { click: () => void open(what) } },
      h('span', { class: 'hs-code-side-tile' }, kit.icon(glyph, { size: 14 })), h('span', { class: 'hs-code-side-text' }, h('b', { text: title }), h('small', { text })), kit.icon('chevron-right', { size: 10 })));
    const about = (path) => { const { folder: inside } = fileParts(path); return path === 'index.html' ? t('sidePageStart') : inside ? t('sidePageIn', { folder: kit.cleanText(inside, 60) }) : t('sidePageOne'); };
    const all = [...found.ports.map((server) => ['server', serverName(server), t('sideServerText'), { port: server.port }]), ...found.pages.map((path) => ['globe', kit.cleanText(path, 120), about(path), { path }])];
    return tools.portions(list, all, (entry) => row(...entry), 60);
  }
  function drawRest(kind, working) {
    const finder = () => kit.button({ label: t('sideFinder'), icon: 'reveal', size: 'small', onClick: () => tools.show(project) });
    switch (kind) {
      case 'looking': return [parts.waiting(t('sideLooking'))];
      case 'opening': return [parts.waiting(t('sideOpeningPage'))];
      case 'gone': return [parts.failed(page.errorText('folder_gone'), () => page.goStart())];
      case 'find-failed': return [parts.failed(page.errorText(found.error), () => void look())];
      case 'choose': return [tools.head(t('sideChoose'), t('sideChooseText')), choices()];
      case 'nothing': return working ? [h('div', { class: 'hs-code-note hs-code-side-empty is-coming' }, sketch.el, h('h2', { text: t(work.page ? 'sideComing' : 'sideNoneYet') }), h('p', { text: t(work.page ? 'sideComingText' : 'sideNothingWorking') }))] : [tools.empty({ glyph: 'eye', title: t('sideNothing'), text: t('sideNothingText'), actions: [kit.button({ label: t('sideLookAgain'), icon: 'refresh', size: 'small', onClick: () => void look() }), finder()] })];
      case 'failed': {
        const code = String(openError?.error?.message ?? mine().error ?? '');
        const told = page.errorText(code);
        // A page that crashed has no code of its own; "something went wrong" would say less than this.
        const plain = !code || told.code === 'unknown' || told.code === 'bad_request' || told.code === 'not_now';
        return [parts.failed({ text: plain ? t('sidePageFailed') : told.text, button: plain ? t('sidePageAgain') : told.button }, told.code === 'folder_gone' ? () => page.goStart() : again)];
      }
      default: return [];
    }
  }
  /** They take the place of the line below for a moment, so nothing moves. After that they are found in the step. */
  function drawFindings(told) {
    footText.hidden = Boolean(told);
    chips.hidden = !told;
    if (!told || told === onChips) return;
    onChips = told;
    const words = [...told.list.map((text) => kit.cleanText(text, 200)), ...(told.more ? [t('sideAndMore', { count: told.more })] : [])];
    chips.replaceChildren(...words.map((text) => h('li', { text, title: text })));
    chips.scrollLeft = 0;
    [...chips.children].forEach((chip, i) => parts.rise(chip, i));
  }
  function draw() {
    if (!now || el.hidden) return;
    const kind = mode();
    const preview = mine();
    const working = model.isBusy(now.open?.session?.phase);
    const looking = Boolean(work.looking);
    sketch.run(kind === 'nothing' && working, work.page);
    const key = JSON.stringify([kind, preview, working, work.page, building, looking, Boolean(fresh), findings?.list, found, String(openError?.error?.message ?? ''), chosen, project]);
    if (key === drawn) { lay(); return; }
    drawn = key;
    const shown = kind === 'open';
    bar.hidden = !shown && kind !== 'opening' && kind !== 'failed';                              // without a page there is nothing to set
    const word = !shown ? (kind === 'opening' ? 'sideOpening' : 'sideStopped') : fresh ? 'sideNew' : building ? 'sideBuilding' : 'sideLive';
    status.set({ text: t(word), tone: { sideStopped: 'warn', sideOpening: 'accent', sideBuilding: 'accent' }[word] || 'ok', live: word === 'sideOpening' || word === 'sideBuilding' });
    status.el.title = kit.cleanText(preview.title, 120);
    pointButton.disabled = !shown;
    pointButton.setAttribute('aria-pressed', String(shown && preview.point));
    for (const [id, button] of Object.entries(sizes)) {
      button.disabled = !shown;
      button.classList.toggle('is-selected', preview.size === id);
      button.setAttribute('aria-pressed', String(preview.size === id));
    }
    reload.setDisabled(!shown && kind !== 'failed');
    outside.el.hidden = Boolean(preview.port);                                                   // a server's address is not a file
    outside.setDisabled(!shown);
    stage.hidden = !shown;
    stage.classList.toggle('is-phone', preview.size === 'phone');
    stage.classList.toggle('is-pointing', shown && preview.point);
    device.dataset.edge = fresh ? 'new' : building ? 'building' : 'calm';
    device.classList.toggle('is-looked-at', looking);
    rest.hidden = shown;
    if (shown) rest.replaceChildren(); else kit.keepFocus(rest, () => rest.replaceChildren(...drawRest(kind, working)));
    foot.hidden = !shown;
    if (shown) {
      const words = kit.cleanText(chosen?.text, 48);
      footText.textContent = preview.point ? t('sidePointHow') : chosen ? (words ? t('sidePointDone', { text: words }) : t('sidePointDoneBare')) : t(looking ? 'sideLookedAt' : working ? 'sideFollows' : 'sideTry');
      drawFindings(preview.point ? null : findings);
      foot.classList.toggle('is-pointing', preview.point);
      cancel.el.hidden = !preview.point;
      name.el.hidden = preview.point;
      const label = preview.port ? t('sideServer', { port: preview.port }) : kit.cleanText(fileParts(preview.path).name, 40);
      name.set({ label, title: t('sideOtherPage', { name: preview.port ? label : kit.cleanText(preview.path, 120) }) });
    }
    lay();
  }

  // Escape ends pointing. (Inside the page itself it is the Mac's side that listens.)
  el.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !mine().point) return;
    event.preventDefault();
    void point(false);
  });

  /** Files were written: the page is loaded again, or looked for if there was none. */
  function follow() {
    const mark = lastWrite(now.open);
    if (mark === written || timer) return;
    timer = setTimeout(() => {
      timer = 0;
      if (el.hidden || !now?.open) return;
      if (mine().point) { follow(); return; }                                                    // not while the person points at something
      written = lastWrite(now.open);
      const kind = mode();
      if (kind === 'open' && !mine().port) {                                                     // a server reloads its own pages
        if (building) isNew();
        act.previewSet({ reload: true }).catch(() => {});
      } else if (kind === 'nothing' || kind === 'choose') void look({ quiet: true });
      feel();
      draw();
    }, SETTLE_MS);
  }
  const stopFollowing = () => { clearTimeout(timer); timer = 0; };

  return {
    el,
    update(state, change) {
      now = state;
      const id = state.open?.session?.project || null;
      if (id !== project) { project = id; found = null; opening = null; openError = null; chosen = null; }
      if ((state.open?.id || null) !== session) { session = state.open?.id || null; calm(); written = lastWrite(state.open); chosen = null; }
      if (state.preview.state === 'closed') { if (!opening) owner = null; }
      else if (owner === null) owner = project;                                                  // open before this view was: taken for this project's
      else if (owner !== project && !closing) { closing = true; act.previewClose().catch(() => {}).then(() => { closing = false; }); }
      if (openError && change.has('preview') && state.preview.state === 'open') openError = null;

      // The part that was pointed at goes into the message. What was already there when the page opened is not news.
      if (lastPoint === undefined) lastPoint = state.point;
      else if (state.point !== lastPoint) {
        lastPoint = state.point;
        chosen = state.point;
        if (chosen) tools.tell({ point: chosen });
      }
      if (chosen && change.has('items') && [...change.items].some((item) => state.open?.find(item)?.kind === 'user')) chosen = null;

      if (project && !folder()?.missing && mine().state === 'closed' && !opening && !openError && found?.project !== project) void look();
      if (project) follow();
      if (change.has('items', 'session', 'preview')) feel();
      draw();
    },
    show() { lay(); },
    /** Escape somewhere else on the page: true when it ended pointing. */
    escape() {
      if (!mine().point) return false;
      void point(false);
      return true;
    },
    leave() { calm(); place.set(null); },
    hide() { calm(); },
  };
}
