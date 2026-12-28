// Capiz › Code: the list behind "/". It opens over the composer while the person types, so the letters stay in the
// field: the arrow keys choose, Return takes, Escape closes. kit.popover can't be used here, it takes the focus.

import { OWN, HERE, readSlash, slashGroups, hiddenCommands } from './composer-logic.mjs';

/**
 * ctx: the view's. field: the text field. host: the composer's card. facts() → { session, busy }.
 * take(row): an entry was chosen. changed(open): it opened or closed.
 */
export function createSlash(ctx, { field, host, facts, take, changed }) {
  const { h, t, kit, act, page, parts } = ctx;
  const titled = (entry) => ({ ...entry, title: t(`composerSlash_${entry.name}`) });
  const own = OWN.map(titled);
  const places = HERE.map(titled);
  const list = h('div', { class: 'hs-code-comp-slash-list', id: 'hsCodeSlash', role: 'listbox', aria: { label: t('composerSlash') } });
  const note = h('div', { class: 'hs-code-comp-slash-note', role: 'status' });
  const el = h('div', { class: 'hs-code-pop hs-code-comp-slash', hidden: true, on: { mousedown: (event) => event.preventDefault() } }, list, note);
  host.append(el);

  const known = new Map();                 // session -> { commands, error, wait }
  let open = false;
  let byButton = false;                    // opened with the button: the field's text is no filter then
  let all = false;
  let rows = [];                           // [{ el, row }] as they stand in the list
  let at = -1;
  let drawn = '';
  let asked = '';

  /** The commands of the open session. Asking for them starts oh-my-pi, so only when the list is really open. */
  function fetchCommands(session, again = false) {
    if (!session) return null;
    const have = known.get(session);
    if (have && !again) return have;
    const entry = { commands: have?.commands || null, error: null };
    known.set(session, entry);
    act.commands({ session }).then(({ commands }) => { entry.commands = commands || []; }, (error) => { entry.error = page.errorText(error); })
      .then(() => { if (open && known.get(session) === entry) draw(true); });
    return entry;
  }

  function choose(next) {
    if (at >= 0) { rows[at]?.el.setAttribute('aria-selected', 'false'); }
    at = next;
    const now = rows[at];
    if (!now) { field.removeAttribute('aria-activedescendant'); return; }
    now.el.setAttribute('aria-selected', 'true');
    field.setAttribute('aria-activedescendant', now.el.id);
    now.el.scrollIntoView({ block: 'nearest' });
  }
  /** Up and down go over the entries that can be used, round and round. */
  function step(by) {
    const usable = rows.filter(({ row }) => !row.off);
    if (!usable.length) return;
    const now = usable.indexOf(rows[at]);
    choose(rows.indexOf(usable[now < 0 ? (by > 0 ? 0 : usable.length - 1) : (now + by + usable.length) % usable.length]));
  }

  const option = (row, index) => h('button', {
    class: 'hs-code-menu-row', id: `hsCodeSlash${index}`, role: 'option', tabIndex: -1, disabled: Boolean(row.off), aria: { selected: 'false' },
    on: { click: () => pick(row), pointermove: () => { if (rows[at]?.row !== row) choose(rows.findIndex((entry) => entry.row === row)); } },
  }, kit.icon(row.glyph, { size: 16 }),
  h('span', { class: 'hs-code-menu-text' }, h('span', { text: kit.cleanText(row.title, 160) })),
  row.asks ? h('span', { class: 'hs-code-comp-asks', title: t('composerSlashAsks') }, kit.icon('shield', { size: 12 }), h('span', { class: 'hs-code-unseen', text: t('composerSlashAsks') })) : null,
  h('small', { class: 'hs-code-menu-hint', text: row.off ? t('composerSlashIdle') : kit.cleanText(row.hint, 60) }));

  function pick(row) {
    if (row.more) { const first = rows.length - 1; all = true; draw(true); choose(Math.min(first, rows.length - 1)); return; }
    close();
    take(row);
  }

  function draw(force = false) {
    const { session, busy } = facts();
    const typed = byButton ? { word: '', command: '' } : readSlash(field.value);
    if (!typed) { close(); return; }
    const entry = fetchCommands(session);
    const commands = entry?.commands || [];
    const same = JSON.stringify([session, typed]);
    const chosen = same === asked ? rows[at]?.row.id : '';     // the commands came in while the person was choosing
    asked = same;
    const key = JSON.stringify([session, busy, typed, all, commands.length, Boolean(entry?.error), Boolean(entry?.commands)]);
    if (!force && key === drawn) return;
    drawn = key;
    const [mine, here] = [own, places].map((list) => (session ? list : list.filter((entry) => entry.fresh)));
    const groups = slashGroups({ commands, ...typed, all, busy, own: mine, here });
    const nodes = [];
    rows = [];
    const add = (row) => { const node = option(row, rows.length); rows.push({ el: node, row }); return node; };
    groups.forEach((group, i) => {
      if (i) nodes.push(h('div', { class: 'hs-code-menu-line', attrs: { 'aria-hidden': 'true' } }));
      const head = group.head ? h('p', { class: 'hs-code-menu-head', id: `hsCodeSlashHead${i}`, text: t(group.head) }) : null;
      nodes.push(h('div', { role: 'group', aria: { labelledby: head?.id } }, head, ...group.rows.map(add)));
    });
    if (!typed.word && !typed.command && !all) {
      nodes.push(h('div', { class: 'hs-code-menu-line', attrs: { 'aria-hidden': 'true' } }), add({ id: 'all', more: true, glyph: 'list', title: t('composerSlashAll'), hint: String(rows.length + hiddenCommands(commands, mine, here)) }));
    }
    const top = list.scrollTop;
    list.replaceChildren(...nodes);
    list.scrollTop = top;
    at = -1;
    drawNote({ entry, typed, session, found: rows.length });
    if (typed.command && !rows.length && entry?.commands) { close(); return; }
    const again = chosen ? rows.findIndex(({ row }) => row.id === chosen && !row.off) : -1;
    if (again < 0) list.scrollTop = 0;
    choose(again >= 0 ? again : rows.findIndex(({ row }) => !row.off));
    room();
  }

  /** The line under the list: still asking, did not work, nothing found, or why the list is short. */
  function drawNote({ entry, typed, session, found }) {
    const parted = (...nodes) => note.replaceChildren(...nodes);
    note.hidden = false;
    if (entry?.error) parted(kit.icon('warning', { size: 14 }), h('span', { text: entry.error.text }), kit.button({ label: t('tryAgain'), kind: 'plain', size: 'small', onClick: () => { fetchCommands(facts().session, true); draw(true); } }).el);
    else if (entry && !entry.commands) parted(kit.spinner({ size: 12 }), h('span', { text: t('composerSlashWaiting') }));
    else if (!session && !(typed.word && found)) parted(h('span', { text: t('composerSlashLater') }));
    else if (!found) parted(h('span', { text: t('composerSlashNone') }));
    else { note.hidden = true; parted(); }
  }

  /** As high as the room above the composer allows. */
  function room() {
    const top = host.closest('.hs-code-main')?.getBoundingClientRect().top ?? 0;
    el.style.setProperty('--comp-room', `${Math.max(120, Math.round(host.getBoundingClientRect().top - top - 8))}px`);
  }

  function show({ button = false } = {}) {
    byButton = button;
    if (!open) {
      open = true;
      all = false;
      drawn = '';
      asked = '';
      el.hidden = false;
      field.setAttribute('aria-controls', list.id);
      field.setAttribute('aria-haspopup', 'listbox');
      document.addEventListener('mousedown', outside, true);
      changed(true);
    }
    draw();
  }
  function close() {
    if (!open) return;
    open = false;
    byButton = false;
    at = -1;
    el.hidden = true;
    for (const name of ['aria-controls', 'aria-haspopup', 'aria-activedescendant']) field.removeAttribute(name);
    document.removeEventListener('mousedown', outside, true);
    changed(false);
  }
  const outside = (event) => { if (!host.contains(event.target)) close(); };

  /** A key in the field while the list is open. True when the list used it. */
  function key(event) {
    if (!open) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { step(event.key === 'ArrowDown' ? 1 : -1); return true; }
    if (event.key === 'Escape') { close(); return true; }
    if (event.key !== 'Enter' && event.key !== 'Tab') return false;
    const row = rows[at]?.row;
    if (!row && rows.length) return true;                       // only entries that have to wait: they say so
    if (event.shiftKey || !row) { close(); return event.key === 'Tab' && !event.shiftKey; }
    // The whole name of a command stands there already: Return sends it, as in a terminal.
    if (event.key === 'Enter' && !row.own && !row.more && field.value.trim() === `/${row.name}`) { close(); return false; }
    pick(row);
    return true;
  }

  return {
    el, show, close, key,
    get open() { return open; },
    /** After each letter: opens at a "/" in front, filters, closes when it is no command any more. */
    typed() {
      if (readSlash(field.value)) show();
      else close();
    },
    /** The catalogue changed, or a session began or ended its work. */
    update({ stale = false } = {}) {
      if (stale) for (const [id, entry] of known) { if (open && id === facts().session) fetchCommands(id, true); else if (entry.commands || entry.error) known.delete(id); }
      if (open) draw(stale);
    },
    /** What oh-my-pi says about a command that stands in the field: { title, ask }, when it is known already. */
    about(session, name) { return known.get(session)?.commands?.find((entry) => entry.name === name) || null; },
  };
}
