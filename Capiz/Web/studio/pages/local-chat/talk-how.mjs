// Capiz › Chat: the one quiet line above an answer. It says what is happening now ("Thinking, 12 s") and, when that is over, what was
// read, searched and thought. Each part unfolds. Thoughts stay folded and are not drawn until somebody wants to see them.
import { isOwnable } from './composer-paste.mjs';
import { createPlain, siteOf } from './prose.mjs';
import { brief, say, show } from './talk-parts.mjs';

/** Only what takes longer gets a time. */
const SLOW = 4000;

/** Errors of a search that only a setting in oMLX repairs. */
const SETTINGS = ['web_setup', 'web_full'];

export function createHow({ h, t, kit, act, go, small }, shared, slip) {
  const row = h('div', { class: 'hs-lc-how' });
  const note = h('p', { class: 'hs-lc-now-note', hidden: true });
  const el = h('div', { class: 'hs-lc-how-box' }, row, note);
  const parts = new Map();               // key → { el, glyph, words }
  let last = null;                       // { message, open, live, question }
  const own = kit.button({ label: t('talkOwnText'), size: 'small', title: t('talkOwnTitle'), className: 'hs-lc-own', onClick: claim });
  own.el.hidden = true;
  let plain = null;                      // the unfolded thought

  const put = (box) => row.after(box);
  function part(key, { glyph, text, quote = '', after = '', live = false, onOpen = null }) {
    let known = parts.get(key);
    if (known && known.button !== Boolean(onOpen)) { known.el.remove(); parts.delete(key); known = null; }
    if (!known) {
      const words = h('span');
      const tail = h('span', { class: 'hs-lc-how-tail' });
      const spot = h('span', { class: 'hs-lc-how-glyph' });
      const made = h(onOpen ? 'button' : 'span', { class: 'hs-lc-how-part', ...(onOpen ? { aria: { expanded: 'false' }, on: { click: () => parts.get(key).open(made) } } : {}) }, spot, words, tail, onOpen ? shared.icon('chevron-right', { size: 8 }) : null);
      known = { el: made, words, tail, spot, button: Boolean(onOpen), glyph: '' };
      parts.set(key, known);
    }
    known.open = onOpen;
    const look = live ? 'live' : glyph;
    if (known.glyph !== look) { known.glyph = look; known.spot.replaceChildren(live ? kit.spinner({ size: 12 }) : shared.icon(glyph, { size: 13 })); known.el.classList.toggle('is-live', live); }
    const says = `${text}|${quote}|${after}`;
    if (known.says !== says) { known.says = says; known.words.replaceChildren(text, ...(quote ? [' ', h('q', { text: quote })] : [])); known.tail.textContent = after; }
    return known.el;
  }

  // ---------- what was read ----------
  function readWords(given) {
    if (given.length > 1) return t('talkReadFiles', { count: given.length });
    const [one] = given;
    if (!one.pages) return t('talkReadFile', { name: brief(one.name, 40) });
    return one.from <= 1 && one.to >= one.pages ? t('talkReadAll', { count: one.pages }) : t('talkReadPart', { from: one.from, to: one.to, count: one.pages });
  }
  function showRead(line) {
    const { message } = last;
    const rows = message.given.map((one) => {
      const detail = one.pages ? t('talkFilePart', { from: one.from, to: one.to, count: one.pages }) : t('talkReadWhole');
      const mark = { kind: 'page', key: `d${one.n}p${one.from}`, n: one.n, page: one.pages ? one.from || 1 : 0, file: one.file, name: one.name, pages: one.pages };
      return h('li', null, h('button', { class: 'hs-lc-row', title: t('talkFileShow', { name: one.name }), on: { click: () => go('side', { mark, near: '' }) } }, shared.icon('file', { size: 13 }), h('b', { text: one.name }), h('span', { text: detail })));
    });
    slip.unfold({ key: `read:${message.id}`, line, put, plain: true, head: [h('b', { text: t('talkReadTitle') })], body: h('ul', { class: 'hs-lc-rows' }, ...rows) });
  }

  // ---------- what was searched ----------
  const searches = (message) => message.steps.filter((step) => step.kind === 'search');
  const heldIn = (message) => searches(message).filter((step) => step.state === 'refused').length;
  const isPasted = (question) => Boolean(question) && !question.mine && question.pasted.some(isOwnable);
  function searchPart(message, question) {
    const held = heldIn(message);
    const links = question?.unopened?.length ?? 0;
    const sent = sentPart(message);
    const tail = held ? t('talkSearchHeld', { count: held }) : '';
    if (sent) return { ...sent, after: tail + (links ? t('talkLinkHeld', { count: links }) : '') };
    // The reason that one can do something about: a text that was pasted counts as somebody else's.
    if (links && held && isPasted(question)) return { glyph: 'slash-circle', text: t('talkBothPasted') };
    if (links) return { glyph: 'slash-circle', text: t(question.mine ? 'talkLinkPrivate' : 'talkLinkPasted', { count: links }), after: tail };
    return held ? { glyph: 'slash-circle', text: t(isPasted(question) ? 'talkSearchPasted' : 'talkSearchRefused') } : null;
  }
  /** "This is my own text": the same question once more, and now its links may be opened and its words searched. */
  function claim() {
    const { message, open } = last;
    void shared.ask(act.again({ chat: open.id, message: message.id, how: 'same', own: true }));
  }
  /** Only when the answer is there, and only where it changes something. */
  function canClaim() {
    const { message, open, live, question } = last;
    return !live && Boolean(message.end) && open.chat?.web === true && !shared.other() && isPasted(question) && Boolean(question.unopened?.length || heldIn(message));
  }
  /** Only somebody with the oMLX app can change a setting. */
  const isSetting = (code) => SETTINGS.includes(code) && !shared.own() && !shared.other();
  /** What went out, or tried to. */
  function sentPart(message) {
    const states = (kind, ...wanted) => message.steps.filter((step) => step.kind === kind && wanted.includes(step.state));
    // The words of a search that failed can have left the Mac too, so it counts as sent.
    const sent = states('search', 'done', 'failed');
    const opened = states('page', 'done');
    const setting = sent.find((step) => isSetting(step.error));
    if (setting) return { glyph: 'warning', text: t('talkSearchSetting') };
    if (states('search', 'done').length) return sent.length > 1 ? { glyph: 'globe', text: t('talkSearchedTimes', { count: sent.length }) } : { glyph: 'globe', text: t('talkSearched'), quote: brief(sent[0].words, 60) };
    if (opened.length) return { glyph: 'globe', text: t('talkOpened', { count: opened.length }) };
    if (sent.length) return { glyph: 'warning', text: t('talkSearchFailed') };
    return states('page', 'failed').length ? { glyph: 'warning', text: t('error_page_none') } : null;
  }
  function sourceRow(source, step, chat) {
    const failed = step?.state === 'failed';
    return h('li', null, h('button', { class: 'hs-lc-row', title: source.url, on: { click: () => { void shared.ask(act.link({ chat, url: source.url })); } } },
      shared.icon(source.read ? 'check' : 'globe', { size: 13 }), h('b', { text: source.title || siteOf(source.url) }),
      h('span', { text: failed ? t(`error_${shared.known(step.error)}`) : source.read ? t('talkSourceRead', { site: siteOf(source.url) }) : siteOf(source.url) })));
  }
  function openOmlx(code) {
    const help = shared.help(code);
    return help && kit.button({ label: help.label, size: 'small', onClick: help.run }).el;
  }
  function showSearch(line) {
    const { message, open, question } = last;
    const step = (n) => message.steps.find((entry) => entry.kind === 'page' && entry.n === n);
    const shown = new Set();
    const lists = (numbers) => { const rows = numbers.filter((n) => !shown.has(n) && shown.add(n)).map((n) => open.source(n)).filter(Boolean); return rows.length ? h('ul', { class: 'hs-lc-rows' }, ...rows.map((source) => sourceRow(source, step(source.n), open.id))) : null; };
    const lastHeld = searches(message).findLast((entry) => entry.state === 'refused');
    const body = h('div', { class: 'hs-lc-found' }, ...searches(message).filter((entry) => entry.state !== 'running').flatMap((entry) => [
      h('p', null, t(entry.state === 'refused' ? 'talkSearchNo' : entry.state === 'failed' ? 'talkSearchTried' : 'talkSearchSent'), ' ', h('q', { text: entry.words })),
      entry === lastHeld && !isPasted(question) ? h('p', { class: 'hs-lc-slip-says', text: t('talkSearchAllow') }) : null,
      entry.state === 'failed' ? h('p', { class: 'hs-lc-slip-says', text: shared.words(shared.known(entry.error ?? 'web_none')) }) : null, isSetting(entry.error) ? openOmlx(entry.error) : null,
      lists(entry.found ?? [])]).filter(Boolean));
    const rest = lists(message.steps.filter((entry) => entry.kind === 'page').map((entry) => entry.n));
    if (rest) body.append(rest);
    const links = question?.unopened ?? [];
    if (links.length) body.append(h('p', null, t('talkLinkNo', { count: links.length }), ' ', h('q', { text: links.join(', ') })));
    if (lastHeld || links.length) {
      if (isPasted(question)) body.append(h('p', { class: 'hs-lc-slip-says', text: t('talkOwnNote') }));
      else if (question?.mine) body.append(h('p', { class: 'hs-lc-slip-says', text: t('talkOwnKept') }));
    }
    if (shown.size) body.append(h('p', { class: 'hs-lc-slip-says', text: t('talkSearchNote') }));
    slip.unfold({ key: `search:${message.id}`, line, put, plain: true, head: [h('b', { text: t('talkSearchTitle') })], body });
  }

  // ---------- what was thought ----------
  function showThought(line) {
    const { message } = last;
    plain = createPlain();
    plain.draw(message.thinking);
    plain.el.tabIndex = 0;
    plain.el.setAttribute('role', 'group');
    plain.el.setAttribute('aria-label', t('talkThoughtTitle'));
    if (!slip.unfold({ key: `think:${message.id}`, line, put, plain: true, head: [h('b', { text: t('talkThoughtTitle') }), h('span', { class: 'hs-lc-soft', text: t('talkThoughtNote') })], body: plain.el, onClose: () => { plain = null; drawNote(); } })) plain = null;
    drawNote();
  }
  /** The end of the thought, on one line. */
  function lastWords(text) {
    const end = text.slice(-400).trimEnd().split('\n').at(-1);
    return brief(end.split(/(?<=[.!?…])\s+/).at(-1) || end, 160);
  }

  // ---------- what happens now ----------
  /** What the page says about the phase, without the time. '' while nothing has to be said here. */
  function nowWords() {
    const { message, open, live } = last;
    const { omlx } = shared.engine.state;
    // Capiz's own oMLX loads the model without a question, and that is what takes the time.
    if (live?.phase === 'starting' && omlx?.own && omlx.models.some((model) => model.id === open.chat?.model && model.loading)) return t('talkLoadsModel');
    if (live?.phase === 'starting') return t(message.given?.some((one) => open.file(one.file)?.state === 'reading') || open.files.some((file) => file.state === 'reading') ? 'talkWaitsForFile' : 'talkStarting');
    if (live?.phase === 'reading') {
      const pages = (message.given ?? []).reduce((sum, one) => sum + (one.pages ? one.to - one.from + 1 : 0), 0);
      const { read } = live;
      // Capiz hears how many words were read, not which page they are on.
      return pages > 1 && read?.total ? t('talkReadingPages', { page: Math.min(pages, Math.max(1, Math.round((pages * read.done) / read.total))), count: pages }) : t('talkReading');
    }
    if (live?.phase === 'searching') return t('talkSearching');
    if (live?.phase === 'opening') { const step = message.steps.findLast((entry) => entry.kind === 'page' && entry.state === 'running'); const source = step && open.source(step.n); return source ? t('talkOpening', { site: siteOf(source.url) }) : t('talkOpeningPage'); }
    return live?.phase === 'stopping' ? t('talkStopping') : '';
  }
  function drawNow() {
    const { message, live, question } = last;
    const passed = live ? Date.now() - live.since : 0;
    const thinking = live?.phase === 'thinking';
    const wanted = [];
    const reading = live && ['waiting', 'starting', 'reading'].includes(live.phase);
    if (message.given?.length && !reading) wanted.push(['read', { glyph: 'file', text: readWords(message.given), onOpen: showRead }]);
    const search = message.steps?.length || question?.unopened?.length ? searchPart(message, question) : null;
    if (search) wanted.push(['search', { ...search, onOpen: showSearch }]);
    if (thinking) wanted.push(['think', { live: true, text: t('talkThinking', { time: shared.time(passed) }), onOpen: showThought }]);
    else if (message.thinking) wanted.push(['think', { glyph: 'local-chat:brain', text: message.thinkMs >= 1000 ? t('talkThought', { time: shared.time(message.thinkMs) }) : t('talkThoughtShort'), onOpen: showThought }]);
    const now = thinking ? '' : nowWords();
    const quote = live?.phase === 'searching' ? brief(message.steps.findLast((step) => step.kind === 'search' && step.state === 'running')?.words ?? '', 60) : '';
    // How long a download takes is said by its card; the seconds of the question would only be a second clock.
    if (live?.phase === 'waiting') wanted.push(['now', { glyph: 'clock', text: t('talkWaiting') }]);
    else if (now) wanted.push(['now', { live: true, text: quote ? t('talkSearchingFor') : now, quote, after: passed > SLOW ? t('talkSince', { time: shared.time(passed) }) : '' }]);
    const keys = new Set(wanted.map(([key]) => key));
    for (const [key, known] of parts) if (!keys.has(key)) { known.el.remove(); parts.delete(key); }
    show(own.el, canClaim());
    // The button stands right behind the reason.
    const order = wanted.flatMap(([key, how]) => (key === 'search' ? [part(key, how), own.el] : [part(key, how)]));
    if (!search) own.el.remove();
    order.forEach((made, i) => { if (row.children[i] !== made) row.insertBefore(made, row.children[i] ?? null); });
    show(row, wanted.length > 0);
    drawNote();
  }
  function drawNote() {
    const { message, live } = last;
    const other = shared.other();
    const text = live?.quiet ? (other ? t('talkQuietOther', { name: other }) : t('talkQuiet')) : live?.phase === 'thinking' && !plain ? lastWords(message.thinking) : '';
    note.classList.toggle('is-quiet', Boolean(live?.quiet));
    say(note, text);
    // Its room stays while the model thinks, so that nothing below moves when a paragraph ends.
    show(note, Boolean(text) || (live?.phase === 'thinking' && !plain));
  }

  return {
    el,
    /** live: only for the message that is being written. */
    draw(message, open, live, question = null) {
      last = { message, open, live, question };
      drawNow();
      if (plain && slip.key === `think:${message.id}`) plain.draw(message.thinking);
    },
    /** Once a second while something runs. */
    tick() { if (last?.live) drawNow(); },
    small,
  };
}
