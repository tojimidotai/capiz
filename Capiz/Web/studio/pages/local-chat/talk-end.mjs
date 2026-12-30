// Capiz › Chat: what stands below an answer: how it ended when it did not simply finish, which pages were not read, the web pages it
// names, and the row of actions.
import { usedMarks } from './marks.mjs';
import { siteOf } from './prose.mjs';
import { dayOf, say, servicesOf, show } from './talk-parts.mjs';

const HOW = { shorter: 'talkHowShorter', simpler: 'talkHowSimpler', more: 'talkHowMore', less: 'talkHowLess' };
/** "Copied" stands there for so long. */
const COPIED = 1600;
/** Buttons that take away what was in the way, and nothing more. */
const REPAIRS = new Set(['chat.omlx.open', 'chat.omlx.find', 'chat.key.set', 'page:model', 'page:models', 'chat.window.main']);

/** So many sources one chat can have (ChatLimit.sourcesPerChat). With them all Capiz sends no search any more. */
const SOURCES = 999;

/** The pages of a file that were not in the request: [[1, 99], [200, 240]]. */
export function unread({ pages, from, to }) {
  if (!pages) return [];
  return [[1, from - 1], [to + 1, pages]].filter(([a, b]) => a <= b);
}

export function createEnd({ h, t, fmt, kit, act, go, small, phone, engine }, shared, slip, { onStep, readAloud }) {
  const { state } = engine;
  const note = h('div', { class: 'hs-lc-note', hidden: true });
  const gaps = h('div', { class: 'hs-lc-gaps', hidden: true });
  const setUp = kit.button({ label: t(small ? 'buttonMain' : 'talkNoFindsSet'), kind: 'plain', size: 'small', onClick: (event) => go('menus', { menu: 'search', at: event.currentTarget, closed: drawFinds }) });
  // The small window has no new chats.
  const fresh = small ? null : kit.button({ label: t('listNew'), kind: 'plain', size: 'small', onClick: () => go('start', {}) });
  const findsWords = h('p');
  const finds = h('div', { class: 'hs-lc-gaps hs-lc-nofinds', hidden: true }, findsWords, setUp.el, fresh?.el);
  const sources = h('div', { class: 'hs-lc-sources', hidden: true });
  const steps = shared.stepper({ before: t('talkAnswerBefore'), after: t('talkAnswerAfter'), onStep });
  const how = h('span', { class: 'hs-lc-word', hidden: true });
  const versions = h('span', { class: 'hs-lc-versions', hidden: true }, steps.el, how);
  let now = null;                        // { message, open, question }
  let timer = null;

  const action = (label, icon, onClick) => { const made = kit.button({ label, icon, kind: 'plain', size: 'small', title: label, ariaLabel: label, onClick, className: 'hs-lc-act' }); return made; };
  const copy = action(t('talkCopy'), 'copy', () => {
    shared.ask(act.copy({ chat: now.open.id, message: now.message.id })).then((done) => {
      if (!done) return;
      copy.set({ label: t('talkCopied'), icon: 'check' });
      clearTimeout(timer);
      timer = setTimeout(() => copy.set({ label: t('talkCopy'), icon: 'copy' }), COPIED);
    });
  });
  const aloud = action(t('talkReadAloud'), 'waveform', () => readAloud(now.message));
  const again = action(t('talkAgain'), 'refresh', () => {
    const { message, open } = now;
    const model = state.omlx?.models?.find((entry) => entry.id === open.chat?.model);
    const try_ = (way) => () => { void shared.ask(act.again({ chat: open.id, message: message.id, how: way })); };
    shared.menu({ anchor: again.el, label: t('talkAgain'), width: 220, rows: [
      { label: t('talkAgainSame'), onPick: try_('same') }, { label: t('talkAgainShorter'), onPick: try_('shorter') }, { label: t('talkAgainSimpler'), onPick: try_('simpler') },
      // A model that cannot think any longer than now gives nothing more.
      ...(model && model.thinking.length > 1 && open.chat.thinking !== model.thinking.at(-1) ? [{ label: t('talkAgainMore'), onPick: try_('more') }] : [])] });
  });
  again.el.setAttribute('aria-haspopup', 'menu');
  again.el.setAttribute('aria-expanded', 'false');
  const save = small || phone ? null : action(t('talkSave'), 'download', () => { void shared.ask(act.save({ chat: now.open.id, message: now.message.id })); });
  const acts = h('div', { class: 'hs-lc-acts', role: 'group', aria: { label: t('talkActions') }, hidden: true }, versions, copy.el, aloud.el, again.el, save?.el);
  const el = h('div', { class: 'hs-lc-end' }, note, gaps, finds, sources, acts);

  // ---------- how it ended ----------
  function endOf({ message, question, open }) {
    const chat = open.id;
    const at = { chat, message: message.id, question: question?.id, model: message.model };
    const more = { label: t('talkGoOn'), run: () => { void shared.ask(act.more({ chat, message: message.id })); } };
    const same = { label: t('talkAgain'), run: () => { void shared.ask(act.again({ chat, message: message.id, how: 'same' })); } };
    const less = { label: t('talkAgainLess'), run: () => { void shared.ask(act.again({ chat, message: message.id, how: 'less' })); } };
    const said = Boolean(message.text.trim());
    const other = shared.other();
    switch (message.end) {
      case 'stopped': return { text: t(said ? 'talkStopped' : 'talkStoppedEarly'), buttons: said ? [more] : [same] };
      case 'length': return said ? { text: t('talkLength'), buttons: [more] } : { text: t('talkLengthThought'), buttons: [less] };
      case 'closed': return { text: t(said ? 'talkClosed' : 'talkClosedEarly'), buttons: said ? [more] : [same] };
      case 'cut': return { text: said ? shared.words('cut') : other ? t('talkCutEarlyOther', { name: other }) : t('talkCutEarly'), tone: 'warn', buttons: said ? [more] : [same] };
      case 'error': return errorOf(message, at, same);
      default: return !said ? { text: t('talkNothing'), buttons: [same] } : null;
    }
  }
  function errorOf(message, at, same) {
    const code = shared.known(message.error);
    const model = state.omlx?.models?.find((entry) => entry.id === (now.open.chat?.model ?? message.model));
    const waits = ['not_loaded', 'loading'].includes(code);
    if (waits && model?.loading) return { text: shared.other() ? shared.words('loading') : t('talkLoading'), tone: 'warn', busy: true, buttons: [] };
    // It was loaded in the meantime: then only the question is left to ask again.
    if (waits && model?.loaded) return { text: t('talkLoaded'), buttons: [same] };
    // Another engine, and nobody had chosen a model. Once there is one, only the question is left to ask again.
    const none = code === 'no_model' && !message.model && Boolean(shared.other());
    if (none && model) return { text: t('talkPicked'), buttons: [same] };
    const help = shared.help(code, { ...at, model: model?.id ?? at.model });
    // What helps does not ask the question again by itself, so that stands beside it.
    return { text: shared.words(code, none), tone: 'warn', detail: message.detail ?? '', buttons: !help ? [] : REPAIRS.has(help.does) ? [help, same] : [help] };
  }
  function drawNote() {
    const end = now.message.end ? endOf(now) : null;
    const told = t(shared.other() ? 'talkDetailOther' : 'talkDetail');
    const says = end ? JSON.stringify([end.text, end.detail && told, end.detail, end.busy, end.buttons.map((button) => button.label)]) : '';
    if (note.dataset.says === says) return;
    note.dataset.says = says;
    show(note, Boolean(end));
    if (!end) { note.replaceChildren(); return; }
    note.classList.toggle('is-warn', end.tone === 'warn');
    const buttons = end.buttons.map((button, i) => kit.button({ label: button.label, size: 'small', kind: end.tone === 'warn' && i === 0 ? 'primary' : 'secondary', onClick: button.run }).el);
    // The words of the engine itself, for somebody who wants to look them up. They are only text.
    const detail = end.detail ? h('details', { class: 'hs-lc-detail' }, h('summary', null, shared.icon('chevron-right', { size: 8 }), told), h('p', { text: end.detail })) : null;
    note.replaceChildren(...[end.busy ? kit.spinner({ size: 13 }) : end.tone === 'warn' ? shared.icon('warning', { size: 15 }) : null, h('p', { text: end.text }), ...buttons, detail].filter(Boolean));
  }

  // ---------- pages that were not read ----------
  function drawGaps() {
    const { message, question } = now;
    const left = message.end && message.text ? (message.given ?? []).flatMap((one) => unread(one).map((range) => ({ ...one, range }))) : [];
    const says = JSON.stringify(left);
    if (gaps.dataset.says === says) return;
    gaps.dataset.says = says;
    show(gaps, left.length > 0);
    const several = (message.given ?? []).length > 1;
    const words = left.map(({ name, range: [from, to] }) => (from === to
      ? several ? t('talkGapFile', { page: from, name }) : t('talkGap', { page: from })
      : several ? t('talkGapsFile', { from, to, name }) : t('talkGaps', { from, to })));
    gaps.replaceChildren(...(left.length ? [h('p', { text: words.join(' ') }), ...(question ? [kit.button({ label: t('talkGapsChoose'), kind: 'plain', size: 'small', onClick: () => go('composer', { edit: question.id, pages: true }) }).el] : [])] : []));
  }

  // ---------- what is wrong with the search ----------
  /** The searches of this answer that say something about who searches: not one that the owner ended (it has no error), and not one without the internet. */
  const searched = () => (now.message.steps ?? []).filter((step) => step.kind === 'search' && (step.state === 'done' || (step.state === 'failed' && step.error && step.error !== 'offline')));
  const isFull = () => now.open.chat?.web === true && now.open.sources.length >= SOURCES;
  /** Nothing was found, and a key of the owner's own would help. */
  const wantsKey = () => Boolean(state.search) && !servicesOf(state).length && now.message.end !== 'stopped' && searched().length > 0 && searched().every((step) => !step.found?.length);
  /** One quiet line at most. Not with an engine that never searches, and nothing about the key on the phone, which can't enter one. */
  function findsNow() {
    if (!now.message.end || shared.other()) return '';
    if (isFull()) return 'talkNoRoom';
    if (phone) return '';
    // While one key works its service steps in for the other one, and there is nothing to do.
    const services = servicesOf(state);
    if (services.length && services.every((one) => one.error)) return searched().length ? `error_${services[0].error}` : '';
    return wantsKey() ? 'talkNoFinds' : '';
  }
  function drawFinds() {
    // The menu hangs on the button: the line stays as it is until the menu is closed, and then `closed` calls this again.
    if (setUp.el.getAttribute('aria-expanded') === 'true') return;
    const key = findsNow();
    show(finds, Boolean(key));
    if (!key) return;
    say(findsWords, t(key));
    show(setUp.el, key !== 'talkNoRoom');
    if (fresh) show(fresh.el, key === 'talkNoRoom');
  }

  // ---------- the web pages that the answer names ----------
  function drawSources() {
    const { message, open } = now;
    const used = message.end && message.sources?.length ? usedMarks(message, open.sources).filter((mark) => mark.kind === 'source') : [];
    const says = used.map((mark) => `${mark.n}|${mark.source.title}|${mark.source.read}|${mark.source.day}`).join('\n');
    if (sources.dataset.says === says) return;
    sources.dataset.says = says;
    show(sources, used.length > 0);
    sources.replaceChildren(...(used.length ? [h('h3', { text: t('talkSources') }), h('ul', null, ...used.map((mark) => {
      const item = h('li');
      const line = h('button', { class: 'hs-lc-source', title: mark.source.url, aria: { expanded: 'false' }, dataset: { at: 'list' }, on: { click: () => slip.show(mark, { near: '', line, chat: open.id, put: (box) => item.append(box) }) } },
        shared.icon('globe', { size: 14 }), h('b', { attrs: { dir: 'auto' }, text: mark.source.title || siteOf(mark.source.url) }), h('span', { text: [siteOf(mark.source.url), dayOf(mark.source, fmt), !mark.source.read && t('talkSourceUnread')].filter(Boolean).join(', ') }), shared.icon('chevron-right', { size: 9 }));
      item.append(line);
      return item;
    }))] : []));
  }

  return {
    el,
    steps: versions,
    draw(message, open, question) {
      now = { message, open, question };
      drawNote();
      drawGaps();
      drawFinds();
      drawSources();
      steps.draw(message.ver);
      const word = HOW[message.how];
      show(how, Boolean(word));
      if (word) say(how, t(word));
      show(versions, Boolean(message.end) && (message.ver?.of > 1));
      const said = Boolean(message.text.trim());
      show(acts, Boolean(message.end) && (said || message.ver?.of > 1));
      for (const button of [copy, aloud, save]) if (button) show(button.el, said);
      // An answer that failed offers this in its note already.
      show(again.el, message.end !== 'error' || said);
      const reading = state.voice?.reading?.message === message.id;
      aloud.set({ label: t(reading ? 'talkReadStop' : 'talkReadAloud'), icon: reading ? 'stop' : 'waveform', title: t(reading ? 'talkReadStop' : 'talkReadAloud') });
      aloud.el.setAttribute('aria-label', t(reading ? 'talkReadStop' : 'talkReadAloud'));
      show(aloud.el, said && !phone && Boolean(state.voice?.voices?.length || reading));
    },
    stop() { clearTimeout(timer); copy.set({ label: t('talkCopy'), icon: 'copy' }); },
  };
}
