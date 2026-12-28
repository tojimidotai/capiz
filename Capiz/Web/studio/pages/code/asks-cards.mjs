// Capiz › Code: one question as a card (asks.mjs shows them one at a time). Kinds: approve · plan · choose · confirm · text ·
// form. A card is built once for its question and then only changed, so what was typed or chosen stays.
// Every text from the agent, a file or a command is a text node; only a plan goes through kit.markdown (Capiz's safe renderer).

import { revealSegments } from '../../../lib/text-safety.mjs';
import * as logic from './asks-logic.mjs';
import { formBody } from './asks-form.mjs';

const LONG_TITLE = 110;
const TALL = { lines: 15, letters: 1300 };       // more than this does not fit into the box of a command
const PLAN = { lines: 18, letters: 1100 };       // a longer plan starts folded
const MAX_ROWS = 2000;                           // parts.diff draws at most this many lines
const MAX_MARKED = 200000;                       // longer texts are shown without looking at each character
const HIDDEN = 48;                               // so much of the conversation's lower edge lies under "The question goes on below"
const BECAUSE = 8000;                            // letters of a reason, as CodeTypes.swift takes them

const PROSE = new Set(['write', 'helpers', 'search']);   // their texts are for people, in any language
const ITS_WORDS = new Set(['choose', 'confirm', 'text', 'form']);   // the title is the agent's own: the card says so above it

let made = 0;

/**
 * createCard(ctx, ask, { send, look }) → { el, ask, heading, title, told({ fresh }), update(info), tick(now), adopt(next), busy(on), fail(told) }
 *   send(payload, button)  answers the question (asks.mjs calls the bridge); look() looks for the saved copy again
 *   info: { helper, todos: { done, total }, place, copy: { state: 'wait' | 'have' | 'none' | 'failed', at } }
 */
export function createCard(ctx, ask, { send, look }) {
  const { h, t, kit, parts, fmt } = ctx;
  const { icon } = kit;
  made += 1;
  const titleId = `hsCodeAsk${made}`;
  const buttons = [];                            // kit buttons and native fields that are off while an answer is on its way
  const fields = [];
  let pressed = null;

  const heading = h('h2', { id: titleId, tabIndex: -1 });
  const asker = ITS_WORDS.has(ask.kind) ? h('span', { id: `${titleId}by`, class: ['hs-code-caption', 'hs-code-ask-by'], text: t('asksBy') }) : null;
  const sub = h('p', { hidden: true });
  const line = parts.line({ mood: 'wait' });
  const body = h('div', { class: 'hs-code-card-body hs-code-ask-body' });
  const note = h('p', { class: 'hs-code-ask-note', role: 'status', hidden: true });
  const el = h('article', { class: 'hs-code-card hs-code-ask-card', dataset: { tone: 'wait', kind: ask.kind }, aria: { labelledby: asker ? `${asker.id} ${titleId}` : titleId } },
    h('div', { class: 'hs-code-hero' }, parts.mark({ size: 52, mood: 'wait' }).el, h('div', null, asker, heading, sub)), line.el, body);
  line.el.hidden = true;

  /** Text that may hold invisible or look-alike characters: they are drawn as marks. */
  const seen = (text, oneLine = true) => revealSegments(String(text ?? ''), { oneLine }).segments.map((part) => (part.chip ? h('span', { class: 'hs-code-odd', text: part.text }) : part.text));
  /** The same for what a yes is about (paths, folders, arguments), by the stricter rule of Capiz's approvals. */
  const drawn = (parts) => parts.map((part) => (part.odd ? h('span', { class: 'hs-code-odd', text: part.text }) : part.text));
  const strictly = (text, oneLine = true) => drawn(logic.marked(text, { oneLine }).parts);
  const button = (options) => { const entry = kit.button({ size: 'large', ...options }); buttons.push(entry); return entry; };
  const actions = (...list) => h('div', { class: 'hs-code-actions' }, ...list.filter(Boolean));
  const say = (text, bad = false) => {
    note.replaceChildren(...(text ? [bad ? icon('warning', { size: 13 }) : null, h('span', { text })].filter(Boolean) : []));
    note.classList.toggle('is-bad', bad);
    note.hidden = !text;
  };
  const setTitle = (text) => {
    const title = text || t('asksBare');
    heading.replaceChildren(...seen(title));
    heading.classList.toggle('is-long', title.length > LONG_TITLE);
  };
  /**
   * A way to say why, beside the refusal: { opener, panel }. It opens a small field in the card. Return sends the refusing option
   * (`value`) with the words; nothing goes out before that. `later`: more buttons after "Send".
   */
  function because(value, { label, told, place, later = [] }) {
    const field = kit.textInput({ placeholder: place, onInput: () => say('') });
    const words = h('p', { id: `${titleId}why`, class: 'hs-code-ask-small', text: told });
    field.el.classList.add('hs-code-ask-input');
    field.el.maxLength = BECAUSE;
    field.el.setAttribute('aria-labelledby', words.id);
    fields.push(field.el);
    const use = () => {
      const why = field.value.trim();
      if (!why) { say(t('asksEmptyText'), true); field.focus(); return; }
      send({ value, because: why }, go);
    };
    const go = button({ label: t('asksSend'), onClick: use });
    const panel = h('div', { class: 'hs-code-ask-because' }, words, h('div', null, field.el, go.el, ...later.map((one) => one.el)));
    const opener = button({ label });
    const more = parts.disclose(opener.el, panel, { onChange(open) {
      say('');
      if (!open) return;
      parts.rise(panel);
      field.el.focus({ preventScroll: true });
      if (panel.getBoundingClientRect().bottom > ctx.scroll.el.getBoundingClientRect().bottom - HIDDEN) ctx.scroll.toRest();
    } });
    field.el.addEventListener('keydown', (event) => {
      if (event.isComposing || event.repeat || !['Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Enter') { use(); return; }
      more.set(false);
      say('');
      opener.el.focus({ preventScroll: true });
    });
    return { opener, panel };
  }
  const skip = () => button({ label: t('asksSkip'), onClick: (_event, me) => send({ cancel: true }, me) });

  let extra = '';                                // the quiet line under the title that belongs to the kind
  let update = () => {};
  let adopt = null;

  // ---------- May it do this? ----------
  /** A row: a quiet word on the left, what it means on the right, and maybe a box below both. */
  const fact = (word, ...content) => h('div', { class: 'hs-code-ask-fact' }, h('dt', { text: word }), ...content);

  const isKnown = (file) => logic.scriptToDiff(file.text) !== null || !/^@@:/m.test(file.text);
  const linesIn = (file) => logic.scriptToDiff(file.text) ?? file.text;
  const openAtFirst = (diffs) => logic.openFiles(diffs.map((file) => linesIn(file).split('\n').length));
  /** One line that opens a panel below it, in a frame of its own or with others. */
  const fileBox = (head, panel) => h('div', { class: 'hs-code-ask-filebox' }, head, panel);
  function fileRows(diffs) {
    const list = h('div', { class: 'hs-code-ask-files' });
    const open = openAtFirst(diffs);
    diffs.forEach((file, i) => {
      const known = isKnown(file);
      const text = linesIn(file);
      const count = known ? logic.countLines(text) : { add: 0, del: 0 };
      const said = [count.add ? t('asksAdded', { count: count.add }) : '', count.del ? t('asksRemoved', { count: count.del }) : ''].filter(Boolean).join(', ');
      const head = parts.fold({ glyph: 'file', text: '', note: said, className: 'hs-code-ask-file' });
      head.querySelector('b').append(...strictly(file.path));
      const panel = h('div', { class: 'hs-code-ask-lines', role: 'region', tabIndex: 0, aria: { label: t('asksLines', { file: kit.cleanText(file.path, 120) }) } });
      parts.disclose(head, panel, {
        open: i < open,
        onOpen: () => {
          const shown = text.length > MAX_MARKED ? text : logic.marked(text, { prose: true }).text;
          const node = known ? parts.diff(shown) : parts.plain(shown);
          for (const cell of known ? node.querySelectorAll('[role="cell"]') : [node]) {
            const pieces = cell.textContent.split(/(\u27e6[^\u27e7]*\u27e7)/);
            if (pieces.length > 1) cell.replaceChildren(...drawn(pieces.map((piece, i) => ({ text: piece, odd: i % 2 === 1 }))));
          }
          panel.append(node);
          if (known && shown.split('\n').length > MAX_ROWS) panel.append(h('p', { class: 'hs-code-ask-small', text: t('asksLinesCut', { count: fmt.num(MAX_ROWS) }) }));
        },
      });
      list.append(fileBox(head, panel));
    });
    return list;
  }

  const small = (text) => h('p', { class: 'hs-code-ask-small', text });
  const warn = (text) => h('p', { class: 'hs-code-ask-warn' }, icon('warning', { size: 14 }), h('span', { text }));
  const warning = (odd) => warn(t('asksOdd', { count: odd }));

  /** The whole command or a text in a box, with what has to be said about it: { el, odd, unseen }. `unseen`: a part is not shown or was not looked at. */
  function textBox(text, { command = false, prose = false } = {}) {
    const long = text.length > MAX_MARKED;
    let node;
    let odd = 0;
    if (long) node = parts.plain(text);
    else if (command) { const told = parts.command(text); node = told.el; odd = told.odd; }
    else { const told = logic.marked(text, { prose }); odd = told.odd; node = parts.plain(''); node.append(...drawn(told.parts)); }
    const tall = text.length > TALL.letters || text.split('\n').length > TALL.lines;
    return { el: h('div', { class: 'hs-code-ask-box' }, node, odd ? warning(odd) : null, long ? small(t('asksUnchecked')) : null, tall ? small(t('asksScroll')) : null), odd, unseen: long };
  }
  function filesBox(diffs) {
    const long = diffs.some((file) => file.text.length > MAX_MARKED);
    const odd = diffs.reduce((sum, { path, text }) => sum + logic.marked(path, { oneLine: true }).odd + (text.length > MAX_MARKED ? 0 : logic.marked(text, { prose: true }).odd), 0);
    return { el: h('div', { class: 'hs-code-ask-box' }, fileRows(diffs), odd ? warning(odd) : null, long ? small(t('asksUnchecked')) : null), odd, unseen: long || diffs.some((file) => isKnown(file) && linesIn(file).split('\n').length > MAX_ROWS) };
  }

  // The beginning of a longer text. "Show all of it" takes the rest only from the step of this very call, and only when it goes on
  // from what is shown (logic.wholeAsk). A call inside another step (`inside`) has nothing more than omp's own text: the step
  // around it is shown apart, as what it is.
  const lost = () => t(typeof ask.command === 'string' ? 'asksLost_command' : 'asksLost');
  function cutRow(about, use) {
    if (!ask.item) return [small(typeof ask.command === 'string' || ask.diffs?.length ? lost() : t('asksMaybe'))];
    const text = h('p', { text: t('asksCut') });
    const rowNote = h('span', { class: 'hs-code-ask-small', role: 'status' });
    const more = kit.button({ label: t('asksShowAll'), size: 'small', onClick: async () => {
      more.setBusy(true);
      rowNote.textContent = t('asksShowAllWait');
      try {
        const got = await ctx.act.output({ session: ask.session, item: ask.item });
        const whole = logic.wholeAsk(about, got?.text);
        if (whole) { use(whole, Boolean(got?.cut)); return; }
        more.el.remove();
        rowNote.textContent = '';
      } catch (error) {
        more.setBusy(false);
        rowNote.textContent = ctx.page.errorText(error).text;
      }
      text.textContent = lost();
    } });
    return [h('div', { class: 'hs-code-ask-cut' }, text, more.el, rowNote)];
  }
  /** "The step it belongs to": opens the text of the step around this call, with its own waiting and error state. */
  function stepAround() {
    const head = parts.fold({ glyph: 'info', text: t('asksInsideStep'), className: 'hs-code-ask-file' });
    const panel = h('div', { class: 'hs-code-ask-lines', role: 'region', tabIndex: 0, aria: { label: t('asksInsideStep') } });
    async function load() {
      panel.replaceChildren(parts.waiting(t('asksInsideWait')));
      try {
        const got = await ctx.act.output({ session: ask.session, item: ask.item });
        const text = String(got?.text ?? '');
        const node = parts.plain(text.length > MAX_MARKED ? text : '');
        if (text.length <= MAX_MARKED) node.append(...strictly(text, false));
        panel.replaceChildren(text.trim() ? node : parts.nothing({ text: t('asksInsideNone') }), ...(got?.cut ? [small(t('asksCut'))] : []));
      } catch (error) { panel.replaceChildren(parts.failed(ctx.page.errorText(error), load)); }
    }
    parts.disclose(head, panel, { onOpen: load });
    return h('div', { class: 'hs-code-ask-files' }, fileBox(head, panel));
  }

  function wayBack(family) {
    const text = h('span');
    const again = kit.button({ label: t('asksCopyAgain'), kind: 'plain', size: 'small', onClick: () => look() });
    const limit = h('span', { class: 'hs-code-ask-limit', text: t('asksCopyLimit') });
    const outside = family !== 'edit' && family !== 'write';
    return {
      el: fact(t('asksBack'), h('dd', null, text, again.el, limit)),
      set(copy) {
        const state = copy?.state || 'wait';
        const next = state === 'have' ? t('asksCopyHave', { time: fmt.dateTime(copy.at, { style: sameDay(copy.at) ? 'time' : 'medium' }) })
          : t(state === 'none' ? 'asksCopyNone' : state === 'failed' ? 'asksCopyFailed' : 'asksCopyWait');
        if (text.textContent !== next) text.textContent = next;
        again.el.hidden = state !== 'failed';
        limit.hidden = !outside || state === 'none';
      },
    };
  }

  function approve() {
    const subject = logic.subjectOf(ask);
    const { family, tool } = subject;
    const file = kit.cleanText(logic.shortPath(subject.file), 60);
    setTitle(family === 'edit' ? (file ? t('asksMay_edit', { file }) : subject.files ? t('asksMayEditMany', { count: subject.files }) : t('asksMayEditSome'))
      : family === 'write' ? (file ? t('asksMay_write', { file }) : t('asksMayWriteSome')) : t(`asksMay_${family}`));

    const name = kit.cleanText(tool, 80);
    const what = h('dd');
    const holder = h('dd', { class: ['hs-code-ask-wide', 'hs-code-ask-box'] });
    const copyButton = subject.body === 'command' ? kit.button({ label: t('asksCopyText'), icon: 'copy', kind: 'plain', size: 'small', onClick: () => copyText(now.text) }) : null;
    const { notice, words } = logic.besideCommand(ask);
    const back = wayBack(family);
    let now = null;                              // what the box shows: { diffs, text, odd, unseen }
    let allow = null;                            // the buttons "yes" and "yes to all …", with the line that says what the second one means
    let all = null;
    const means = h('p', { class: 'hs-code-ask-small', id: `${titleId}all`, text: t(`asksMeans_${family}`, { tool: name }) });

    /** Draws what a yes is about. `cut`: only its beginning is known. `end`: more of it can't be shown. */
    function drawSubject(about, { cut = false, end = false } = {}) {
      const { body: kind, diffs, text } = logic.subjectOf(about);
      const { more, folder } = logic.besideCommand(about);
      const outside = [subject.file, ...(kind === 'diffs' ? diffs.map((one) => one.path) : [])].filter(logic.isOutside).length;
      const main = kind === 'none' ? null : kind === 'diffs' ? filesBox(diffs) : textBox(text, { command: kind === 'command', prose: PROSE.has(family) });
      const beside = more ? textBox(more) : null;
      const hadFocus = holder.contains(document.activeElement);
      holder.replaceChildren(...[
        main?.el,
        ...(outside ? [warn(t(subject.files > 1 ? 'asksOutsideSome' : 'asksOutside'))] : []),
        ...(beside ? [small(t('asksBeside')), beside.el] : []),
        ...(folder ? [small(t('asksFolderUnused'))] : []),
        ...(ask.inside ? [small([t('asksInside'), cut ? t('asksInsideCut') : family === 'command' ? t('asksInsideCommand') : ''].join(' ').trim()), ask.item ? stepAround() : null] : cut ? cutRow(about, (whole, stillCut) => { drawSubject(whole, { end: stillCut }); what.replaceChildren(...sentence(shownPlace)); }) : []),
        end ? small(t('asksStillCut')) : null,
        notice ? h('p', { class: 'hs-code-ask-small' }, ...seen(t('asksNotice', { text: notice }))) : null,
      ].filter(Boolean));
      holder.hidden = !holder.childNodes.length;
      if (hadFocus) holder.querySelector('pre, [tabindex="0"], button')?.focus({ preventScroll: true });
      now = { diffs: kind === 'diffs' ? diffs : null, text, odd: Boolean(main?.odd || beside?.odd), unseen: Boolean(cut || end || main?.unseen || beside?.unseen) };
      judge();
    }
    /** A yes to all is not offered for a text with marks or with a part that nobody has seen; then the single yes is a normal button too. */
    function judge() {
      allow?.set({ kind: now.unseen ? 'secondary' : 'primary' });
      const offer = Boolean(all) && !now.unseen && !now.odd;
      if (all) all.el.hidden = !offer;
      means.hidden = !offer;
    }
    drawSubject(ask, { cut: Boolean(ask.cut) });
    body.append(h('dl', { class: 'hs-code-ask-facts' },
      fact(t('asksWhat'), what, copyButton ? h('dd', { class: 'hs-code-ask-copy' }, copyButton.el) : null, holder),
      words ? fact(t('asksWhy'), h('dd', { class: 'hs-code-ask-why' }, h('span', null, ...seen(words, false)), h('small', { class: 'hs-code-caption', text: t('asksOwnWords') }))) : null,
      back.el));

    const row = actions();
    let why = null;
    for (const option of ask.options || []) {
      const label = option.tone === 'allow' ? t('asksYes') : option.tone === 'deny' ? t('asksNo') : option.tone === 'allow-session' ? t(`asksAll_${family}`) : kit.cleanText(option.label, 60);
      const one = button({ label, kind: 'secondary', onClick: (_event, me) => send({ value: option.value }, me) });
      if (option.tone === 'allow') allow = one;
      if (option.tone === 'allow-session') { all = one; one.el.setAttribute('aria-describedby', means.id); }
      if (option.tone === 'deny' && !why) {
        why = because(option.value, { label: t('asksBecause'), told: t('asksBecauseLabel'), place: t('asksBecausePlace') });
        row.append(h('span', { class: 'hs-code-actions' }, one.el, why.opener.el));                  // the two stay side by side
      } else row.append(one.el);
    }
    judge();
    body.append(...[row, why?.panel, means].filter(Boolean));

    /** What it does, in one sentence. Names of files and folders come from the agent, so they are drawn with marks. */
    const sentence = (place) => {
      if (family === 'command' && place) return strictly(t('asksWhatIn', { folder: place }));
      if (family === 'write' && subject.file) return strictly(t('asksWhatInto', { file: subject.file }));
      if (family === 'edit') {
        const { diffs } = now;
        const how = t(diffs?.every(isKnown) ? 'asksWhat_edit' : 'asksWhatRaw');
        return [diffs && openAtFirst(diffs) < diffs.length ? `${how} ${t('asksWhatOpen')}` : how];
      }
      if (!name || name === '?') return [t('asksWhatPlain')];
      if (subject.body === 'none' && !['helpers', 'write'].includes(family)) return [t('asksWhatBare', { tool: name })];
      return [t(`asksWhat_${family}`, { tool: name })];
    };
    let shownPlace;
    update = (info) => {
      const place = logic.folderOf(ask.folder, info.place);
      if (place !== shownPlace) { shownPlace = place; what.replaceChildren(...sentence(place)); }
      back.set(info.copy);
      const { done = 0, total = 0 } = info.todos || {};
      line.el.hidden = !total;
      if (total) line.set({ total, done: Math.min(done, total - 1) });
    };
  }
  const sameDay = (at) => new Date(at).toDateString() === new Date().toDateString();
  async function copyText(text) {
    try { await ctx.page.copy(text); ctx.page.say(t('copyDone')); } catch { ctx.page.fail('not_now'); }
  }

  // ---------- Plan ----------
  function plan() {
    setTitle(t('asksPlanTitle'));
    extra = t('asksPlanNote');
    const text = String(ask.plan?.text ?? '').trim();
    if (text) {
      const words = kit.markdown(text);
      const paper = h('div', { class: 'hs-code-ask-plan' }, h('p', { class: 'hs-code-caption', text: t('asksOwnWords') }), words);
      body.append(paper);
      if (text.length > PLAN.letters || text.split('\n').length > PLAN.lines) {
        paper.classList.add('is-folded');
        words.inert = true;
        const more = kit.button({ label: t('asksPlanAll'), size: 'small', onClick: () => { paper.classList.remove('is-folded'); words.inert = false; more.el.remove(); heading.focus({ preventScroll: true }); } });
        body.append(h('div', { class: 'hs-code-ask-unfold' }, more.el));
      }
    } else body.append(h('p', { class: 'hs-code-ask-small', text: t('asksPlanEmpty') }));
    const cut = Boolean(ask.plan?.cut) || !text;                          // then "Build it" is a normal button, as in approve()
    if (ask.plan?.cut) body.append(h('p', { class: 'hs-code-ask-small', text: t('asksPlanCut') }));
    const row = actions();
    let why = null;
    for (const option of ask.options || []) {
      // The refusal is "Change the plan…": what should change is written at once, or later in the conversation.
      if (/^refine/i.test(option.value) && !why) {
        const later = button({ label: t('asksPlanLater'), kind: 'plain', onClick: (_event, me) => send({ value: option.value }, me, () => ctx.page.compose({ text: '', append: true })) });
        why = because(option.value, { label: t('asksPlanChange'), told: t('asksPlanChangeLabel'), place: t('asksPlanChangePlace'), later: [later] });
        row.append(why.opener.el);
      } else {
        row.append(button({
          label: option.tone === 'allow' ? t('asksPlanYes') : kit.cleanText(option.label, 60), kind: option.tone === 'allow' && !cut ? 'primary' : 'secondary', onClick: (_event, me) => send({ value: option.value }, me),
        }).el);
      }
    }
    body.append(...[row, why?.panel].filter(Boolean));
  }

  // ---------- Choose one, or tick several ----------
  function choice(option, input) {
    return h('label', { class: 'hs-code-ask-option' }, input, h('i', { attrs: { 'aria-hidden': 'true' } }),
      h('span', null, h('b', null, ...seen(option.label)), option.about ? h('small', null, ...seen(option.about, false)) : null));
  }
  function choose() {
    const { head, rest } = logic.titleParts(ask.title);
    setTitle(head);
    extra = rest;
    const { picks, marks, ends } = logic.optionsOf(ask);
    if (ask.many) {
      const inputs = marks.map((option) => h('input', { type: 'checkbox', on: { change: () => send({ value: option.value }, null, null, () => { inputs[marks.indexOf(option)].checked = !inputs[marks.indexOf(option)].checked; }) } }));
      fields.push(...inputs);
      const tick = (options) => options.forEach((option, i) => { inputs[i].checked = Boolean(option.on); });
      tick(marks);
      body.append(h('div', { class: ['hs-code-ask-options', 'is-many'], role: 'group', aria: { labelledby: titleId } }, ...marks.map((option, i) => choice(option, inputs[i]))));
      if (ends.length) body.append(h('p', { class: 'hs-code-ask-small', text: t('asksTick', { done: kit.cleanText(ends[0].label, 40) }) }));
      body.append(actions(...ends.map((option, i) => button({ label: kit.cleanText(option.label, 60), kind: i ? 'secondary' : 'primary', onClick: (_event, me) => send({ value: option.value }, me) }).el), skip().el));
      adopt = (next) => { tick(logic.optionsOf(next).marks); };
      return;
    }
    let chosen = Number.isInteger(ask.start) && picks[ask.start] ? ask.start : -1;
    const use = () => { if (chosen < 0) { say(t('asksPickOne'), true); return; } send({ value: picks[chosen].value }, go); };
    const inputs = picks.map((option, i) => {
      const input = h('input', { type: 'radio', attrs: { name: titleId }, on: {
        change: () => { chosen = i; say(''); },
        keydown: (event) => { if (event.key === 'Enter' && !event.repeat) { event.preventDefault(); use(); } },
      } });
      input.checked = i === chosen;
      return input;
    });
    fields.push(...inputs);
    const many = picks.length > 6 && picks.every((option) => !option.about && option.label.length < 28);
    body.append(h('div', { class: ['hs-code-ask-options', many && 'is-tight'], role: 'radiogroup', aria: { labelledby: titleId } }, ...picks.map((option, i) => choice(option, inputs[i]))));
    const go = button({ label: t('asksUse'), kind: 'primary', onClick: use });
    body.append(actions(go.el, skip().el));
  }

  // ---------- Yes or no ----------
  function confirm() {
    const { head, rest } = logic.titleParts(ask.title);
    setTitle(head);
    const text = [rest, String(ask.message ?? '').trim()].filter(Boolean).join('\n\n');
    if (text.length > 320) body.append(h('p', { class: 'hs-code-ask-text' }, ...seen(text, false)));
    else extra = text;
    body.append(actions(button({ label: t('asksConfirmYes'), kind: 'primary', onClick: (_event, me) => send({ yes: true }, me) }).el, button({ label: t('asksNo'), onClick: (_event, me) => send({ yes: false }, me) }).el));
  }

  // ---------- A text ----------
  function text() {
    const { head, rest } = logic.titleParts(ask.title);
    setTitle(head);
    extra = rest;
    const field = kit.textInput({ value: ask.preset || '', placeholder: kit.cleanText(ask.hint, 160), multiline: Boolean(ask.long), rows: 6, type: ask.secret ? 'password' : 'text', onInput: () => say('') });
    field.el.setAttribute('aria-labelledby', titleId);
    field.el.classList.add('hs-code-ask-input');
    if (ask.secret) field.el.setAttribute('autocomplete', 'new-password');
    fields.push(field.el);
    const go = button({ label: t('asksSend'), kind: 'primary', onClick: () => use() });
    const use = () => {
      if (!ask.long && !field.value.trim()) { say(t('asksEmptyText'), true); field.focus(); return; }
      send({ value: field.value }, go);
    };
    field.el.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing || event.repeat || (ask.long && !event.metaKey)) return;
      event.preventDefault();
      use();
    });
    const hint = ask.secret ? t('asksSecret') : ask.long ? t('asksSendKeys') : '';
    body.append(...[field.el, hint ? h('p', { class: 'hs-code-ask-small', text: hint }) : null, actions(go.el, skip().el)].filter(Boolean));
  }

  // ---------- A form ----------
  function form() {
    const { head } = logic.titleParts(ask.title);
    const given = head && head !== logic.PLAIN_FORM_TITLE ? head : '';
    const cancel = button({ label: t('asksFormCancel'), title: t('asksFormStops'), onClick: (_event, me) => send({ cancel: true }, me) });
    const built = formBody(ctx, ask, { title: given, seen, choice, onFields: (list) => fields.push(...list), note: say, send: (data) => send({ data }, go) });
    const go = built ? button({ label: t('asksSend'), kind: 'primary', onClick: () => built.use() }) : null;
    setTitle(built?.title || given || t('asksFormTitle'));
    extra = built ? t('asksFormNote') : '';
    body.append(built ? built.el : h('p', { class: 'hs-code-ask-text', text: t('asksFormBroken') }), actions(go?.el, cancel.el));
    if (built) body.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.metaKey && !event.isComposing && !event.repeat) { event.preventDefault(); built.use(); } });
  }

  ({ approve, plan, choose, confirm, text, form }[ask.kind] || confirm)();
  body.append(note);

  const showSub = (info, now) => {
    const left = logic.secondsLeft(card.ask.until, now);
    const told = [
      card.ask.helper ? (info.helper ? t('asksFromHelper', { name: kit.cleanText(info.helper, 60) }) : t('asksFromAHelper')) : '',
      extra,
      left === null ? '' : left ? t('asksTimeLeft', { time: fmt.duration(left, { style: 'clock' }) }) : t('asksTimeOver'),
    ].filter(Boolean);
    const next = told.join(' ');
    if (sub.textContent !== next) sub.replaceChildren(...seen(next, false));
    sub.hidden = !next;
  };
  let known = { todos: null, copy: null, place: '', helper: '' };

  const card = {
    el,
    ask,
    heading,
    update(info) { known = info; update(info); showSub(info, Date.now()); },
    tick(now) { if (card.ask.until) showSub(known, now); },
    /** The next question of the same list (ticks): this card goes on with it. */
    adopt(next) { if (!adopt) return false; card.ask = next; ask = next; adopt(next); card.busy(false); return true; },
    busy(on, by = null) {
      if (on) { pressed = by; for (const entry of buttons) entry.set({ disabled: true, busy: entry === by }); } else { for (const entry of buttons) entry.set({ disabled: false, busy: false }); }
      for (const field of fields) field.disabled = on;
      el.setAttribute('aria-busy', String(on));
      say(on ? t('asksSending') : '');
    },
    sent() { pressed?.setBusy(false); say(t('asksSent')); },
    /** It did not work. `final`: the question is closed, so the buttons stay off. */
    fail(told, { final = false } = {}) {
      card.busy(false);
      if (final) { for (const entry of buttons) entry.set({ disabled: true }); for (const field of fields) field.disabled = true; }
      say(told.text, true);
      if (!final) pressed?.el.focus({ preventScroll: true });
    },
    get title() { return heading.textContent; },
    /** The title where it stands without the card: in the list of the others, and (`fresh`) for a screen reader when it comes up. */
    told: ({ fresh = false } = {}) => (asker ? t('asksNewBy', { title: heading.textContent }) : fresh ? t('asksNew', { title: heading.textContent }) : heading.textContent),
  };
  return card;
}
