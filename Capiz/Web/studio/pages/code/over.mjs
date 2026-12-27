// Capiz › Code: the bar on top of the side panel while it lies over the conversation (a narrow window). It has the way back in
// words and says what happened below the panel: a question that waits here or in another conversation, or that the work ended.

/**
 * createOver({ kit, h, t, parts, state, model }, { back, toAsk, toOther, toEnd }) → { el, update({ over, ready, others }) }
 *   back() closes the panel. toAsk() and toEnd() do that too and lead to the question or to the result. toOther(id) opens that conversation.
 *   others: { text, id } of a question in another conversation, or null (the frame has the words for it already).
 */
export function createOver({ kit, h, t, parts, state, model }, { back, toAsk, toOther, toEnd }) {
  const note = h('div', { class: 'hs-code-over-note', role: 'status' });
  const el = h('div', { class: 'hs-code-over', hidden: true }, kit.button({ label: t('overBack'), icon: 'chevron-left', kind: 'plain', size: 'small', onClick: back }).el, note);
  let known = '';                      // the end of the work that the person has seen, or that was there before the panel came over it
  let session = null;
  let shown = '';

  /** How the newest request ended: '' while it works. */
  function endOf(open) {
    if (open.session?.phase === 'broken') return `${model.lastRequest(open.items)} broken`;
    const result = model.resultOf(open.items, model.lastRequest(open.items));
    return result && !result.gone ? `${result.request} ${result.state}` : '';
  }
  const ENDS = { completed: ['overDone', 'ok', 'overShowEnd'], stopped: ['overStopped', 'quiet', 'overShowEnd'] };

  function say(key, ...content) {
    if (key === shown) return;
    shown = key;
    note.replaceChildren(...content);
    note.hidden = !content.length;
  }
  const button = (label, onClick, kind = 'secondary') => kit.button({ label, kind, size: 'small', onClick }).el;

  return {
    el,
    update({ over, ready, others }) {
      const { open } = state;
      const end = ready ? endOf(open) : '';
      if (ready && (!over || session !== open.id)) { known = end; session = open.id; }
      el.hidden = !over;
      if (!over || !ready) { say(''); return; }
      const ask = open.asks[0];
      if (ask) say(`ask ${ask.id}`, kit.icon('code:hand', { size: 14 }), h('span', { text: t('overAsks') }), button(t('overShowAsk'), toAsk, 'primary'));
      else if (others) say(`other ${others.id} ${others.text}`, kit.icon('code:hand', { size: 14 }), h('span', { text: others.text }), button(t('elsewhereOpen'), () => toOther(others.id)));
      else if (end && end !== known) {
        const [text, tone, label] = ENDS[end.split(' ')[1]] || ['overFailed', 'warn', 'overShowWhy'];
        say(`end ${end}`, parts.status({ text: t(text), tone }).el, button(t(label), toEnd, 'plain'));
      } else say('');
    },
  };
}
