// Capiz › Chat: speaking. The words appear where typed words would stand, the ones that may still change in grey. They are never sent by
// themselves. "Throw it away" brings back what stood in the field before.
import { calm, say, show } from './talk-parts.mjs';

const BARS = 48;
const CODES = { load: 'voice_load', no: 'voice_no', denied: 'voice_denied' };

/** field(): the textarea. changed(how): the text in it is another one, `back` if it is an older one again. trouble(code): why it can't start. */
export function createVoice(parts, shared, { field, changed, trouble }) {
  const { h, t, kit, engine, act, small } = parts;
  const { state } = engine;
  let before = null;                     // { text, from, to }: the field when it began, and where the words go
  let thrown = false;                    // what still comes after "Throw it away" is not wanted
  let since = 0;
  let timer = null;
  const levels = new Array(BARS).fill(0.08);

  const words = h('div', { class: 'hs-lc-live', role: 'textbox', aria: { label: t('composerSpoken'), readonly: 'true', live: 'polite' }, hidden: true });
  const bars = h('span', { class: 'hs-lc-level', attrs: { 'aria-hidden': 'true' } }, ...levels.map(() => h('i')));
  const time = h('span', { class: 'hs-lc-time' });
  const away = h('button', { class: 'hs-lc-round', title: t('composerThrow'), aria: { label: t('composerThrow') }, on: { click: () => end(true) } }, shared.icon('close', { size: 11 }));
  const language = h('button', { class: 'hs-lc-pick', hidden: true, aria: { haspopup: 'menu', expanded: 'false' }, on: { click: () => pickLanguage() } });
  const stop = kit.button({ label: t('composerListenStop'), icon: 'stop', kind: 'secondary', size: 'small', className: 'hs-lc-listen-stop', onClick: () => end(false) });
  stop.el.hidden = true;
  const row = h('div', { class: 'hs-lc-listen', hidden: true }, away, bars, time, language);

  const nameOf = (id) => { try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(id) ?? id; } catch { return id; } };
  function pickLanguage() {
    const { language: now, languages } = state.voice;
    shared.menu({ anchor: language, label: t('composerLanguage'), width: 250, rows: languages.filter((entry) => entry.state !== 'no').map((entry) => ({
      label: nameOf(entry.id), note: entry.state === 'load' ? t('composerLanguageLoad') : '', checked: entry.id === now,
      // The next click on the microphone listens in the new language.
      onPick: () => { if (entry.id === now) return; end(false); void shared.ask(act.prefsSet({ language: entry.id })); },
    })) });
  }

  const on = () => Boolean(state.open) && state.voice?.listening === state.open.id;
  const gap = (left, right) => (left && right && !/\s$/.test(left) && !/^[\s.,;:!?]/.test(right) ? ' ' : '');
  /** Puts words that stay where the cursor was. */
  function insert(text) {
    const box = field();
    const { value } = box;
    const from = Math.min(before?.from ?? value.length, value.length);
    const [left, right] = [value.slice(0, from), value.slice(Math.min(before?.to ?? from, value.length))];
    const said = gap(left, text) + text;
    box.value = left + said + gap(said, right) + right;
    const at = left.length + said.length;
    if (before) { before.from = at; before.to = at; }
    box.setSelectionRange(at, at);
    changed({ partsIn: () => [] });
  }
  function hear() {
    const { done, now } = engine.takeHeard();
    if (done && !thrown) insert(done);
    if (!on()) return;
    const { value } = field();
    const from = before?.from ?? value.length;
    const [left, right] = [value.slice(0, from), value.slice(before?.to ?? from)];
    words.replaceChildren(left, h('i', { text: gap(left, now) + now }), h('b', { class: 'hs-lc-caret' }), right);
    if (!left && !now && !right) words.prepend(h('i', { text: t('composerSpeak') }));
    words.scrollTop = words.scrollHeight;
  }
  function level() {
    levels.push(0.08 + 0.92 * Math.min(1, state.open?.level ?? 0));
    levels.shift();
    [...bars.children].forEach((bar, i) => bar.style.setProperty('--v', (calm() ? levels.at(-1) : levels[i]).toFixed(2)));
  }
  function end(throwAway) {
    thrown = throwAway;
    if (throwAway && before) { field().value = before.text; before = null; changed({ back: true }); }
    void shared.ask(act.voiceStop());
  }

  let was = false;
  return {
    words, row, stop: stop.el, on, hear,
    /** Inside the click on the microphone. */
    listen() {
      const can = state.voice?.can;
      if (can !== 'yes') { trouble(CODES[can] ?? 'voice_no'); return; }
      thrown = false;
      act.voiceListen({ chat: state.open.id }).catch((error) => trouble(shared.known(error)));
    },
    draw(note) {
      const now = on();
      if (now && !was) {
        const { value, selectionStart, selectionEnd } = field(); before = { text: value, from: selectionStart, to: selectionEnd };
        since = Date.now();
        levels.fill(0.08);
        timer = setInterval(() => say(time, clock(Date.now() - since)), 1000);
        say(time, clock(0));
      }
      if (note.has('heard', 'voice')) hear();
      if (now && note.has('level')) level();
      const ended = was && !now;
      was = now;
      if (ended) { clearInterval(timer); timer = null; }
      show(words, now);
      show(row, now);
      show(stop.el, now);
      const choice = !small && (state.voice?.languages ?? []).filter((entry) => entry.state !== 'no').length > 1;
      show(language, now && choice);
      if (now) say(language, nameOf(state.voice.language));
      return ended;
    },
    /** `before` stays: the last words can still come. */
    hide() { clearInterval(timer); timer = null; was = false; },
  };
}
const clock = (ms) => { const all = Math.floor(ms / 1000); return `${Math.floor(all / 60)}:${String(all % 60).padStart(2, '0')}`; };
