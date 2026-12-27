// Capiz › Chat: the list of all questions of a chat, to jump to one. It marks where the person is, and it says from where on the model
// still sees what was written.
import { brief, show } from './talk-parts.mjs';

/** From so many questions on there is a list, and from so many a field to look for one. */
export const JUMP_FROM = 4;
const FILTER_FROM = 13;

/** questions: [{ id, text, files }], first: the id of the question from which on the model sees everything, or null. */
export function openJump({ h, t }, shared, { anchor, questions, current, first, model, onPick }) {
  const rows = questions.flatMap((question, i) => [
    ...(first === question.id && i ? [{ head: t('talkJumpSees', { model }) }] : []),
    { label: brief(question.text) || t('talkJumpFiles', { count: question.files.length }), count: i + 1, current: question.id === current, onPick: () => onPick(question.id) },
  ]);
  const field = questions.length >= FILTER_FROM ? h('input', { class: 'hs-lc-jump-field', type: 'text', placeholder: t('talkJumpFilter'), attrs: { autocomplete: 'off', spellcheck: 'false' }, aria: { label: t('talkJumpFilter') } }) : null;
  const none = h('p', { class: 'hs-lc-menu-head', text: t('talkJumpNone'), hidden: true });
  const made = shared.menu({ anchor, label: t('talkJump'), width: 360, placement: 'bottom', rows, above: field && h('div', null, field, none) });
  if (!made) return;
  made.list.classList.add('hs-lc-jump');
  field?.addEventListener('input', () => {
    const wanted = field.value.trim().toLowerCase();
    let left = 0;
    for (const row of made.list.children) {
      const words = row.dataset.words;
      const on = words === undefined ? !wanted : words.toLowerCase().includes(wanted);
      if (on) left += 1;
      show(row, on);
    }
    show(none, !left);
  });
  made.list.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
}
