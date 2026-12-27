// Capiz › Chat: one answer of the model: the quiet line above it, its text with its figures and pictures, and what stands below.
import { createProse } from './prose.mjs';
import { createHow } from './talk-how.mjs';
import { createEnd } from './talk-end.mjs';
import { show } from './talk-parts.mjs';

export function createAnswer(parts, shared, slip, { onStep, readAloud }) {
  const { h, t, act } = parts;
  let chat = '';
  let growing = false;
  let asked = null;                      // the question
  const prose = createProse({
    t,
    copyText: (text) => act.copy({ text }),
    loadPicture: (mark) => shared.picture(chat, mark),
    onLink: (address) => { void shared.ask(act.link({ chat, url: address })); },
    onMark: (mark, { near, el: line }) => { if (mark) slip.show(mark, { near, line, chat, put: slip.under(line, prose.el, growing) }); },
  });
  const how = createHow(parts, shared, slip);
  const end = createEnd(parts, shared, slip, { onStep, readAloud: () => readAloud(id, slip.without(() => prose.spoken())) });
  const el = h('div', { class: 'hs-lc-answer' }, h('h2', { class: 'hs-lc-unseen', text: t('talkModel') }), how.el, prose.el, end.el);
  let id = '';

  return {
    el,
    steps: end.steps,
    get id() { return id; },
    /** live: null, or the live state when it is this message that is being written. */
    draw(message, open, question, live) {
      id = message.id;
      chat = open.id;
      growing = !message.end;
      asked = question;
      el.classList.toggle('is-writing', live?.phase === 'writing' && !live.quiet);
      how.draw(message, open, live, asked);
      prose.draw({ text: message.text, growing, answer: message, sources: open.sources, files: open.files });
      show(prose.el, Boolean(message.text));
      end.draw(message, open, question);
    },
    /** Only the end of the text grew. */
    grow(message, open, live) {
      prose.draw({ text: message.text, growing: !message.end, answer: message, sources: open.sources, files: open.files });
      show(prose.el, Boolean(message.text));
      how.draw(message, open, live, asked);
    },
    tick: how.tick,
    stop() { prose.stop(); end.stop(); },
  };
}
