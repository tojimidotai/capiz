// Capiz › Chat: the empty chat: a greeting, and four things to try, each with a small drawing of what comes out of it. An example only fills the
// field; sending stays with the person. Recent chats stand here only while the sidebar with the whole list is hidden (page.css looks at that). On the
// phone there is only the greeting.
import { createGreetings, isPast } from './greetings.mjs';
import { svg } from './rich/draw.mjs';
import { createShared, say, show } from './talk-parts.mjs';

const RECENT = 4;

// ---------- the small drawings: `is-violet` and so on are colours of the theme (start.css) ----------
const line = (d, more = {}) => svg('path', { class: 'is-line', d, ...more });
const box = (x, y, width, height, tone) => svg('rect', { class: `is-shape is-${tone}`, x, y, width, height, rx: 4 });
const word = (x, y, width, tone = 'soft') => svg('path', { class: `is-word is-${tone}`, d: `M${x} ${y}h${width}` });
/** Where each one begins, so that all of them stand on the edge of the words below. */
const LEFT = { Diagram: 2, Table: 8, File: 17, Drawing: 3 };
const DRAWINGS = {
  Diagram: () => [
    line('M31 28h7M58 28h5.5V14.5H69M63.5 28v13.5H69'),
    line('m35.5 25.5 2.5 2.5-2.5 2.5M66.5 12l2.5 2.5-2.5 2.5M66.5 39l2.5 2.5-2.5 2.5'),
    box(3, 19, 28, 18, 'violet'), svg('path', { class: 'is-shape is-teal', d: 'M48 17.5 58.5 28 48 38.5 37.5 28z' }), box(69, 6, 25, 17, 'amber'), box(69, 33, 25, 17, 'violet'),
    word(10, 28, 14), word(75.5, 14.5, 12), word(75.5, 41.5, 12),
  ],
  Table: () => [
    svg('path', { class: 'is-ground is-violet', d: 'M9 17.5V9.5a4 4 0 0 1 4-4h70a4 4 0 0 1 4 4v8z' }), svg('path', { class: 'is-ground is-teal', d: 'M9 28.5h78v11H9z' }),
    svg('rect', { class: 'is-line', x: 9, y: 5.5, width: 78, height: 45, rx: 4 }), line('M9 17.5h78M9 28.5h78M9 39.5h78M38 5.5v45M62.5 5.5v45'),
    word(15, 11.5, 14), word(43.5, 11.5, 12), word(68, 11.5, 12), word(15, 23, 17), word(15, 34, 12, 'strong'), word(15, 45, 15),
    word(43.5, 23, 8), word(43.5, 34, 13, 'strong'), word(43.5, 45, 10), word(68, 23, 11), word(68, 45, 7), svg('path', { class: 'is-line is-teal', d: 'm69.5 34 2.5 2.5 5-5.5' }),
  ],
  File: () => [
    svg('path', { class: 'is-shape is-violet', d: 'M22 4.5h21l10 10V47.5a4 4 0 0 1-4 4H22a4 4 0 0 1-4-4v-39a4 4 0 0 1 4-4z' }), line('M43 4.5v6a4 4 0 0 0 4 4h6'),
    word(25, 14, 11), word(25, 22, 20), svg('rect', { class: 'is-ground is-amber', x: 22.5, y: 26.5, width: 26, height: 7.5, rx: 2 }), word(25, 30, 21, 'strong'), word(25, 38, 17), word(25, 45, 20),
    line('M49 30.5h11'), svg('path', { class: 'is-shape is-amber', d: 'M64 19.5h16a4 4 0 0 1 4 4v13a4 4 0 0 1-4 4h-9l-5.5 4.5v-4.5H64a4 4 0 0 1-4-4v-13a4 4 0 0 1 4-4z' }), word(66, 27, 12), word(66, 33.5, 8),
  ],
  Drawing: () => [
    svg('path', { class: 'is-beam is-amber', d: 'M36 15.5 92 3v21z' }), svg('path', { class: 'is-ground is-violet', d: 'M4 51.5c4-9 11-12 21-12.5h16c8 1 13 5 16 12.5z' }),
    svg('path', { class: 'is-shape is-violet', d: 'M28.5 39.5 30 20h8l1.5 19.5z' }), line('m29.4 27 9.2 3M28.9 34l10.3 3'), svg('path', { class: 'is-shape is-amber', d: 'M30.5 20v-7h7v7z' }), line('m29 13 5-4.5 5 4.5zM28.5 20h11'),
    svg('path', { class: 'is-shape is-amber', d: 'M17 6.5a6.5 6.5 0 1 0 5.5 9.5A5.5 5.5 0 0 1 17 6.5z' }), svg('path', { class: 'is-word is-soft', d: 'M50 6h.01M62 31h.01M8 26h.01M78 29h.01' }),
    svg('path', { class: 'is-line is-teal', d: 'M60 46c3-3 5-3 8 0s5 3 8 0 5-3 8 0 5 3 8 0M66 52c3-3 5-3 8 0s5 3 8 0' }),
  ],
};

export function create(parts) {
  const { h, t, engine, act, go, kit } = parts;
  const shared = createShared(parts);
  const greet = createGreetings();
  let hello = greet();
  let greeted = '';                      // the empty chat for which it stands here
  let away = false;
  const title = h('h2');
  const note = h('p');
  const home = h('p', { class: 'hs-lc-start-home' }, shared.icon('local-chat:laptop', { size: 13 }), h('span', { text: t('helloHome') }));
  const again = kit.button({ label: t('buttonAgain'), kind: 'primary', onClick: () => { void engine.start(); } });
  const example = (name, onClick) => h('button', { class: 'hs-lc-try', on: { click: onClick } },
    svg('svg', { class: 'hs-lc-try-art', viewBox: `${LEFT[name]} 0 96 56`, 'aria-hidden': 'true', focusable: 'false' }, DRAWINGS[name]()), h('b', { text: t(`start${name}`) }), h('small', { text: t(`start${name}Note`) }));
  const ask = (name) => example(name, () => go('composer', { text: t(`start${name}Text`) }));
  /** Behind the panel of the Mac this example has faded, and the cursor would stand nowhere: what comes next is the question about the file. */
  async function pick() {
    await shared.ask(act.filePick({ chat: engine.state.open.id }));
    const at = document.activeElement;
    if (at === document.body || (el.contains(at) && engine.state.open?.files.length)) void go('composer');
  }
  const tries = h('div', { class: 'hs-lc-tries', role: 'group', aria: { label: t('startExamples') } },
    ask('Diagram'), ask('Table'), example('File', () => { void pick(); }), ask('Drawing'));
  const list = h('ul');
  const recent = h('section', { class: 'hs-lc-start-recent', aria: { label: t('startRecent') } }, h('h3', { text: t('startRecent') }), list);
  const el = h('div', { class: 'hs-lc-start' }, h('div', { class: 'hs-lc-start-in' }, h('div', { class: 'hs-lc-start-hello' }, title, note, home, again.el), ...(parts.phone ? [] : [tries, recent])));

  function when(time) {
    const at = new Date(time);
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / 86400000);
    return days <= 0 ? at.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' }) : days < 7 ? at.toLocaleDateString('en', { weekday: 'long' }) : at.toLocaleDateString('en', { month: 'short', day: 'numeric' });
  }
  function drawRecent(state) {
    const chats = state.chats.filter((chat) => !chat.empty && chat.id !== state.open?.id)
      .sort((a, b) => Number(b.temporary) - Number(a.temporary) || Number(b.pinned) - Number(a.pinned) || b.updated - a.updated).slice(0, RECENT);
    const about = (chat) => (chat.temporary ? t('pageTemporary') : chat.unread ? t('startUnread') : chat.files ? t('startFiles', { count: chat.files }) : '');
    const says = JSON.stringify(chats.map((chat) => [chat.id, chat.title, chat.pinned, chat.updated, about(chat)]));
    if (list.dataset.says !== says) {
      list.dataset.says = says;
      list.replaceChildren(...chats.map((chat) => h('li', null, h('button', { class: 'hs-lc-recent', on: { click: () => go('talk', { chat: chat.id }) } },
        shared.icon(chat.temporary ? 'local-chat:temporary' : chat.pinned ? 'local-chat:pin' : 'chats', { size: 14 }), h('b', { text: chat.title || t('startNameless') }), h('span', { text: about(chat) }), h('time', { text: when(chat.updated) })))));
    }
    show(recent, chats.length > 0);
  }

  return {
    el,
    draw(state, note_) {
      const failed = state.phase === 'failed';
      const ready = state.phase === 'ready';
      const temporary = ready && Boolean(state.open?.chat?.temporary);
      const id = state.open?.id ?? '';
      if (away || (greeted && id && id !== greeted) || (isPast(hello) && !state.open?.draft && !state.open?.files.length)) hello = greet();
      away = false;
      greeted = id;
      say(title, t(failed ? 'startFailed' : temporary ? 'startTemporary' : `hello${hello}`));
      say(note, failed ? t(`error_${shared.known(state.error)}`) : t(state.phase === 'waiting' ? 'startWaiting' : temporary ? 'startTemporaryNote' : shared.coming() ? 'startComing' : `hello${hello}Note`));
      show(home, ready && !temporary && !shared.coming());
      show(again.el, failed);
      if (parts.phone) return;
      show(tries, ready);
      // An example would mix with what somebody has begun, and older chats are in the way of it. They only fade, so that nothing moves under the
      // first letter.
      const begun = !state.open?.chat || Boolean(state.open.draft || state.open.files.length);
      for (const part of [tries, recent]) { part.classList.toggle('is-away', begun); part.inert = begun; }
      if (!ready) { show(recent, false); return; }
      if (note_.has('open', 'chat', 'chats')) drawRecent(state);
    },
    /** Whoever comes back is greeted anew. */
    hide() { away = true; },
  };
}
