// Capiz › Code: the question about a strange folder. It can bring settings, programs and servers that act by themselves. Until
// somebody says yes they are left out, and work can begin without them, so this never stands in the way. The composer shows it
// above its card: on the start page for the chosen project, and in a conversation that runs without the project's own things.

import { isTooSoon, marked } from './asks-logic.mjs';
import { leave, placeOf } from './asks-leave.mjs';

const KINDS = ['settings', 'programs', 'servers'];
const MOST = 4;                                  // names in one row; all of them are in Abilities
const LONGEST = 80;

/** after(): it was answered, so the focus goes on to the request. */
export function createTrust(ctx, { after }) {
  const { h, t, kit, parts, act, page } = ctx;
  const more = () => kit.button({ label: t('startTrustMore'), kind: 'plain', size: 'small', onClick: () => page.openAbilities('project') });

  // ---------- the question ----------
  const rows = h('dl', { class: 'hs-code-start-trust-rows' });
  const note = h('p', { class: 'hs-code-start-trust-note', role: 'status', hidden: true });
  const no = kit.button({ label: t('startTrustNo'), size: 'small', onClick: (_event, me) => answer(false, me) });
  const yes = kit.button({ label: t('startTrustYes'), size: 'small', onClick: (_event, me) => answer(true, me) });
  const card = h('section', { class: 'hs-code-start-trust', aria: { labelledby: 'hsCodeTrust' }, hidden: true },
    h('span', { class: 'hs-code-start-trust-sign' }, kit.icon('shield', { size: 16 })),
    h('div', null, h('h3', { id: 'hsCodeTrust', text: t('startTrustTitle') }), rows, h('p', { text: t('startTrustMeans') }), note,
      h('div', { class: 'hs-code-actions' }, no.el, yes.el, h('span', { class: 'hs-code-grow' }), more().el)));

  // ---------- what stays of it ----------
  const words = h('span');
  const line = h('p', { class: 'hs-code-start-trust-line', hidden: true }, kit.icon('shield', { size: 12 }), words, more().el);

  const el = h('div', { class: 'hs-code-start-trust-place', hidden: true }, card, line);
  let project = null;
  let shownAt = 0;
  let drawn = '';

  /** The answer counts from the next request on: a running oh-my-pi keeps what it started with. */
  async function answer(use, button) {
    if (isTooSoon(shownAt, performance.now())) return;               // the card came up under a click that was meant for something else
    const { id } = project;
    for (const one of [no, yes]) one.set({ disabled: true, busy: one === button });
    note.hidden = true;
    try {
      await act.projectTrust({ project: id, use });
      if (use) page.say(t('startTrustUsed'));
      after();
    } catch (error) {
      if (project?.id === id) { note.textContent = page.errorText(error).text; note.hidden = false; }
    } finally { for (const one of [no, yes]) one.set({ disabled: false, busy: false }); }
  }

  /** The names come from the folder: hidden and look-alike letters are drawn as marks. */
  const named = (name) => h('span', null, ...marked(String(name).slice(0, LONGEST), { oneLine: true }).parts.map((part) => (part.odd ? h('span', { class: 'hs-code-odd', text: part.text }) : part.text)));
  function row(kind) {
    const names = project.brings?.filter((entry) => entry.kind === kind).flatMap((entry) => entry.names) || [];
    if (!names.length) return [];
    return [h('dt', { text: t(`startTrust_${kind}`) }), h('dd', null, ...names.slice(0, MOST).flatMap((name, i) => [i ? ', ' : null, named(name)]), names.length > MOST ? ` ${t('startTrustRest', { count: names.length - MOST })}` : null)];
  }

  return {
    el,
    /** project: the one on screen. session: the open conversation, or null on the start page. busy: it works, so the question is only a line. */
    update({ project: next, session, busy }) {
      const said = next && !next.missing && (!session || session.guarded) ? next.trust : '';
      const what = said === 'ask' ? (busy ? 'later' : 'ask') : said === 'no' ? 'no' : '';
      const now = JSON.stringify([next?.id, what, what === 'ask' ? next.brings : null]);
      if (now === drawn) return;
      const answered = !card.hidden && project?.id === next?.id && what !== 'ask';
      const seen = Boolean(drawn);
      drawn = now;
      project = next;
      if (answered) leave(card, placeOf(card), parts);
      card.hidden = what !== 'ask';
      line.hidden = !what || what === 'ask';
      el.hidden = !what;
      if (what === 'ask') {
        rows.replaceChildren(...KINDS.flatMap(row));
        note.hidden = true;
        shownAt = performance.now();
        if (seen) parts.rise(card);                            // what was there from the start does not arrive
      } else if (what) words.textContent = t(what === 'no' ? 'startTrustOut' : 'startTrustLater');
    },
  };
}
