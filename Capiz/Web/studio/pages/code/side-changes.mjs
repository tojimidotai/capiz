// Capiz › Code: the files a request changed, as Capiz compared them itself (CODE-PLAN.md 6.4), each with its changed lines
// behind one click. While a request runs there is nothing to compare yet: then the files that oh-my-pi reports are shown,
// and they are called that. Names and lines are data: text nodes, never markdown, never HTML.

import { fileParts, isGitData, shownRequest, wordsOf, writtenSoFar } from './side-model.mjs';

const KEEP = 8;

export function createChanges(ctx, tools) {
  const { kit, h, t, fmt, parts, act, page, model } = ctx;
  const body = h('div', { class: 'hs-code-side-scroll' });
  const el = tools.pane('changes', body);
  const answers = new Map();           // key → { state: 'waiting' | 'ready' | 'failed', data, error }
  const openFiles = new Set();         // "request/path" of the files whose lines are open
  let rows = { at: '', seen: false, files: new Map() };        // the files of the request on show, by path; seen: they were drawn before
  let now = null;
  let drawn = '';

  function ask(key, session, request) {
    const entry = { state: 'waiting', data: null, error: null };
    answers.set(key, entry);
    while (answers.size > KEEP) answers.delete(answers.keys().next().value);
    act.changes({ session, request }).then((data) => { entry.state = 'ready'; entry.data = data; }, (error) => { entry.state = 'failed'; entry.error = error; }).then(draw);
    return entry;
  }

  // ---------- one file ----------
  const count = (one, value) => t(one, { count: value });
  function facts(change) {
    const folder = Number.isFinite(change.folder);
    const kind = t(`side${folder ? 'Folder' : 'File'}${change.kind === 'added' ? 'New' : change.kind === 'removed' ? 'Removed' : 'Changed'}`);
    const { add = 0, del = 0 } = change;
    const size = folder ? t('fileCount', { count: change.folder })
      : change.binary ? t('sideFileBinary')
        : change.kind === 'changed' && add && del ? t('sideFileDelta', { add: fmt.num(add), del: fmt.num(del) })
          : change.kind === 'changed' ? (add ? count('sideFileAdded', add) : del ? count('sideFileLess', del) : '')
            : (add || del) ? count('sideFileLines', add || del) : '';
    return [kind, size].filter(Boolean).join(' · ');
  }
  function lines(change, session, request) {
    const panel = h('div', { class: 'hs-code-side-lines-panel' });
    const load = () => {
      panel.replaceChildren(h('p', { class: 'hs-code-side-wait', role: 'status' }, kit.spinner({ size: 12 }), t('sideCodeLoading')));
      act.diff({ session, request, path: change.path }).then((answer) => {
        const nothing = answer.binary || !String(answer.text || '').trim();
        panel.replaceChildren(nothing ? h('p', { class: 'hs-code-side-wait', text: t('sideCodeNone') }) : parts.diff(answer.text),
          ...(answer.cut ? [h('p', { class: 'hs-code-side-wait is-end', text: t('sideCodeCut') })] : []));
      }, (error) => {
        const told = page.errorText(error);
        panel.replaceChildren(h('div', { class: 'hs-code-side-wait', role: 'alert' }, h('span', { text: told.text }), kit.button({ label: t('tryAgain'), size: 'small', kind: 'plain', onClick: load })));
      });
    };
    return { panel, load };
  }
  function file(change, { session, request, project, live }, told) {
    const { name, folder } = fileParts(change.path);
    const shown = kit.cleanText(name, 120);
    const full = kit.cleanText(change.path, 300);
    const text = h('p', null, h('b', { text: shown, title: full }), h('small', null, folder ? h('span', { text: `${kit.cleanText(folder, 160)}/` }) : null, folder ? ' ' : null, told));
    const isFolder = Number.isFinite(change.folder);
    const about = kit.button({ label: t('sideAsk'), kind: 'plain', size: 'small', className: 'hs-code-side-ask', ariaLabel: t('sideAskAbout', { name: shown }), onClick: () => tools.tell({ text: t('sideAskText', { path: full }), append: true }) });
    const top = h('div', { class: 'hs-code-side-file-top' }, text, isFolder ? null : about);
    const item = h('li', { class: 'hs-code-side-file' }, top);
    if (live) return item;
    if (isGitData(change.path)) {
      told.textContent = t(change.kind === 'removed' ? 'sideGitRemoved' : 'sideGitChanged');
      about.el.remove();
      top.append(kit.button({ icon: 'reveal', size: 'small', title: t('sideGitCopy'), ariaLabel: t('sideGitCopy'), onClick: () => tools.show(project, change.path, request) }).el);
      return item;
    }
    if (change.kind !== 'removed') kit.contextMenu(top, () => [{ id: 'finder', title: t('sideFinder'), onSelect: () => tools.show(project, change.path) }]);
    if (isFolder || change.binary) {
      if (change.kind !== 'removed') top.append(kit.button({ icon: 'reveal', size: 'small', title: t('sideFinder'), ariaLabel: `${t('sideFinder')}: ${shown}`, onClick: () => tools.show(project, change.path) }).el);
      return item;
    }
    const key = `${request}/${change.path}`;
    const { panel, load } = lines(change, session, request);
    const code = kit.button({ label: t('sideCode'), icon: 'chevron-right', size: 'small', className: 'hs-code-side-code', ariaLabel: t('sideCodeOf', { name: shown }) });
    parts.disclose(code.el, panel, { open: openFiles.has(key), onOpen: load, onChange: (open) => { if (open) openFiles.add(key); else openFiles.delete(key); } });
    top.append(code.el);
    item.append(panel);
    return item;
  }
  /** A file that did not change keeps its element: a movement, the focus or open lines in it go on. */
  function row(change, about) {
    const key = JSON.stringify([change, Boolean(about.live)]);
    const known = rows.files.get(change.path);
    if (known?.key === key) return known.item;
    const told = document.createTextNode(facts(change));
    const item = file(change, about, told);
    rows.files.set(change.path, { key, item, told, change, before: known?.change || null, news: true });
    return item;
  }
  const files = (changes, about) => tools.portions(h('ul', { class: 'hs-code-side-files' }), changes, (change) => row(change, about));
  /** What came while the person watches comes up, one after the other, and its numbers count on from where they were. */
  function arrive() {
    let turn = 0;
    for (const entry of rows.files.values()) {
      const { item, told, change, before, news } = entry;
      entry.news = false;
      if (!news || !rows.seen) continue;
      if (!before) { parts.rise(item, turn); turn += 1; }
      if (change.binary || Number.isFinite(change.folder) || isGitData(change.path)) continue;
      const { add = 0, del = 0 } = change;
      const [plus, minus] = [Math.min(add, before?.add || 0), Math.min(del, before?.del || 0)];
      const from = plus + minus;
      const between = (a, b, part) => b && Math.max(1, Math.round(a + (b - a) * part));
      const write = (n) => { const part = add + del > from ? (n - from) / (add + del - from) : 1; told.textContent = facts({ ...change, add: between(plus, add, part), del: between(minus, del, part) }); };
      write(from);
      parts.countUp(item, from, add + del, write);
    }
  }

  // ---------- the pane ----------
  function draw() {
    if (!now || el.hidden) return;
    const { open } = now;
    const session = open?.session;
    if (!session) { body.replaceChildren(); drawn = ''; return; }
    const about = { ...shownRequest(open, now.ui.side.request), session: session.id, project: session.project };
    const { request, result, running } = about;
    const asked = result ? `${session.id}:${request}:${result.id}:${result.at}:${result.files}:${result.state}` : '';
    const entry = result ? answers.get(asked) || ask(asked, session.id, request) : null;
    const written = running || (entry && entry.state !== 'waiting') ? writtenSoFar(open.items, request) : [];
    const at = `${session.id}:${request}`;
    if (rows.at !== at) rows = { at, seen: false, files: new Map() };
    const there = running || entry?.state === 'ready';
    const key = JSON.stringify([session.id, request, running, about.older, about.gone, asked, entry?.state, entry?.error?.message, running ? written : 0]);
    if (key !== drawn) {
      drawn = key;
      tools.redraw(body, () => body.replaceChildren(...content({ about, result, entry, written, open })));
      arrive();
    }
    rows.seen ||= there;
  }
  function content({ about, result, entry, written, open }) {
    const { request, running, older, gone } = about;
    if (!request || (!result && !running)) return [tools.empty({ glyph: 'code:diff', title: t('sideChangesNone'), text: t('sideChangesNoneText') })];
    const words = model.shortText(kit.cleanText(wordsOf(open.items, request), 200), 90);
    const from = result && words ? t('sideFrom', { text: words, time: tools.when(result.at) }) : '';
    const newest = older ? kit.button({ label: t('sideShowNewest'), size: 'small', kind: 'plain', onClick: () => page.openSide('changes') }) : null;
    const note = gone ? tools.banner({ tone: 'warn', glyph: 'code:undo', text: t('sideChangesGone'), action: newest }) : older ? tools.banner({ glyph: 'code:copies', text: t('sideChangesOlder'), action: newest }) : null;
    if (running) {
      if (!written.length) return [note, tools.empty({ glyph: 'code:diff', title: t('sideWrittenNone'), text: t('sideWrittenText') })].filter(Boolean);
      return [note, tools.head(t('sideWritten', { count: written.length }), t('sideWrittenText')), files(written.map((change) => ({ ...change, kind: 'changed' })), { ...about, live: true })].filter(Boolean);
    }
    if (entry.state === 'waiting') return [note, parts.waiting(t('sideChangesLoading'))].filter(Boolean);
    const noCopy = entry.state === 'failed' ? ['copies_none', 'copy_failed'].includes(entry.error.message) : !result.point && !entry.data.changes.length;
    // Files were changed, but there is nothing to compare: the copies of an old request are gone.
    const tooOld = entry.state === 'ready' && result.point && !entry.data.changes.length && result.files > 0;
    if ((noCopy || tooOld) && written.length) {
      const why = tooOld ? t('sideWrittenOld') : entry.state === 'failed' ? `${page.errorText(entry.error).text} ${t('sideWrittenOnly')}` : t('sideWrittenOnly');
      return [note, tools.head(t('sideChanged', { count: written.length }), from), tools.banner({ text: why }), files(written.map((change) => ({ ...change, kind: 'changed' })), { ...about, live: true })].filter(Boolean);
    }
    if (entry.state === 'failed') {
      const told = page.errorText(entry.error);
      const again = () => { answers.clear(); drawn = ''; draw(); };
      return [note, parts.failed(told, noCopy ? null : told.code === 'folder_gone' ? () => page.goStart() : again)].filter(Boolean);
    }
    const { changes = [], files: count = changes.length, notCovered = [], more = false } = entry.data;
    const left = notCovered.length ? h('div', { class: 'hs-code-side-left' }, h('p', { text: t('sideNotCovered') }), h('p', { class: 'is-paths', text: tools.names(notCovered) })) : null;
    if (!changes.length) return [note, tools.empty({ glyph: 'code:diff', title: t(tooOld ? 'sideChangesOld' : 'sideChangesEmpty'), text: t(tooOld ? 'sideChangesOldText' : 'sideChangesEmptyText') }), left].filter(Boolean);
    return [note, tools.head(t('sideChanged', { count }), from), result.state !== 'completed' ? tools.banner({ glyph: 'info', text: t('sideChangesStopped') }) : null, files(changes, about),
      more ? tools.banner({ text: t('sideMoreFiles'), action: kit.button({ label: t('sideFinder'), size: 'small', kind: 'plain', onClick: () => tools.show(about.project) }) }) : null, left].filter(Boolean);
  }

  return {
    el,
    update(state, change) {
      now = state;
      if (change.has('ui', 'open', 'items', 'session')) draw();
    },
    leave() { rows.seen = false; },
    hide() { rows.seen = false; },
  };
}
