// Capiz › Code: what the parts of the sheet "Abilities" are built from: lists whose rows stay the same elements (so a switch
// that moves and the focus are not lost when Capiz tells something new), switches, pop-ups and buttons that say what went wrong.

/** page.fail says it when something did not work; the control then stands as it did before. */
export function createRows({ h, t, kit, parts, page }) {
  const { icon } = kit;

  const chip = (text) => h('span', { class: 'hs-code-abil-chip', text });
  const caption = (text) => h('h4', { class: 'hs-code-caption', text });
  const note = (text) => h('p', { class: 'hs-code-abil-note', text });
  /** What stands where a list would be, while there is nothing in it. */
  const nothing = (glyph, text) => { const words = h('p', { text }); return { el: h('div', { class: 'hs-code-abil-none' }, icon(glyph, { size: 18 }), words), say(next) { words.textContent = next; } }; };

  /** One row: words on the left, its controls at the end. */
  function row({ title = '', about = '', mono = false, chips = [], lead = null, end = [] }) {
    const name = h('b', { text: title });
    const small = h('small', { class: mono ? 'is-mono' : null, text: about, title: mono ? about : null });
    const side = h('span', { class: 'hs-code-abil-end' }, ...end);
    const el = h('li', { class: 'hs-code-abil-row' }, lead, h('div', { class: 'hs-code-abil-words' }, h('span', { class: 'hs-code-abil-name' }, name, ...chips), small), side);
    small.hidden = !about;
    return { el, end: (...next) => side.replaceChildren(...next), about(next) { small.textContent = next; small.hidden = !next; } };
  }

  /** A list that keeps its rows. key(entry) names one, make(entry) builds it: { el, set?(entry) }. */
  function list({ label, key = null, make = null, rows: fixed = [] }) {
    const el = h('ul', { class: 'hs-code-abil-list', aria: { label } }, ...fixed);
    const rows = new Map();
    let first = true;
    function set(entries) {
      const wanted = new Map(entries.map((entry) => [key(entry), entry]));
      const at = [...el.children].findIndex((node) => node.contains(document.activeElement));
      for (const [id, entry] of rows) if (!wanted.has(id)) { entry.el.remove(); rows.delete(id); }
      let place = el.firstElementChild;
      for (const [id, entry] of wanted) {
        const known = rows.get(id);
        const mine = known ?? make(entry);
        if (!known) rows.set(id, mine);
        mine.set?.(entry);
        if (mine.el === place) place = place.nextElementSibling;
        else { el.insertBefore(mine.el, place); if (!first) parts.rise(mine.el); }
      }
      // The row with the focus went away: the next one gets it, else what stands around the list.
      if (at >= 0 && !el.contains(document.activeElement)) (el.children[Math.min(at, el.children.length - 1)]?.querySelector('button:not(:disabled)') ?? el.closest('[tabindex]'))?.focus({ preventScroll: true });
      el.hidden = !wanted.size;
      first = false;
    }
    if (make) el.hidden = true;
    return { el, set };
  }

  /** A switch. save(on) sends it. */
  function toggle({ label, on = false, disabled = false, reason = '', save }) {
    const handle = kit.toggle({ checked: on, label, disabled, disabledReason: reason, onChange: async (next) => {
      try { await save(next); } catch (error) { handle.set(!next); page.fail(error); }
    } });
    return handle;
  }
  /** A pop-up button of the Mac. save(id) sends the choice; `empty` stands in it while nothing is chosen. */
  function choice({ label, empty = '', items = [], save }) {
    let was;
    const handle = kit.popup({ ariaLabel: label, label: empty, items, countsAsFilter: false, onChange: async (id) => {
      try { await save(id); was = id; } catch (error) { handle.set(was); page.fail(error); }
    } });
    return { el: handle.el, setDisabled: handle.setDisabled, set(next, list = null) { was = next; if (list) handle.setItems(list); handle.set(next); } };
  }
  /** A button that waits for its answer. */
  function button({ onClick, ...look }) {
    return kit.button({ size: 'small', ...look, onClick: async (event, me) => {
      me.set({ busy: true });
      try { await onClick(event, me); } catch (error) { page.fail(error); } finally { me.set({ busy: false }); }
    } });
  }

  return { chip, caption, note, nothing, row, list, toggle, choice, button, fromProject: () => chip(t('abilitiesFromProject')) };
}
