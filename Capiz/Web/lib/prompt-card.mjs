// The approval / clarify card shown above the composer. One card at a time: the
// oldest prompt of the session being viewed, with a count of the ones queued
// behind it. Every piece of text that came from Hermes (the command, the diff,
// the question, the choices) is set with textContent, so none of it is parsed
// as markup.
//
// Security round 5 (sec-fix5, the strict rule): in an approval card every character outside printable ASCII in the
// command, the edit's file path, the diff lines and the request's description is drawn marked (hidden ones as ⟦U+…⟧
// chips, every other one as itself inside a marked chip whose code points are in its title and VoiceOver label), a
// warning says such characters can look like others, and the card offers only Approve once / Reject. These fields are
// drawn strictly left to right: the box has direction ltr (dir="ltr"), and each mark is an isolate, so right-to-left
// letters can't reorder the ASCII around them.
//
// Security round 6 (sec-fix6): the card offers nothing it can't show in full. A command longer than Capiz keeps
// (MAX_COMMAND_CHARS), an edit whose text, diff (MAX_DIFF_ROWS, every line whole) or file names (MAX_EDIT_PATH_CHARS,
// MAX_EDIT_PATHS) don't fit, offers only Reject (rck5-5, rck5-3). An edit names every file it touches (Hermes' `paths`),
// inside the diff box Allow waits for (rck5-3). Hermes' own display markers in the command and description (secrets it
// replaced: `[REDACTED PRIVATE KEY]`, `***`, `abcdef...wxyz`; escapes it wrote for hidden characters: `\u202e`) are
// flagged where they stand, explained in a warning, and make the card "Approve once" at most (rck5-1, rck5-2).
//
// Security round 7 (sec-fix7): Hermes can also delete a secret value with its quotes and line breaks and leave no marker
// (rck6-1), so every place where that may have happened (a secret flag, `docker login -p`, an empty secret value, an
// Authorization header without a visible reference; findHermesSites in text-safety.mjs) gets an amber chip "Hermes may
// have hidden text here", a warning, and "Approve once" at most. A request Hermes marks as risky (its danger class) is
// offered neither "This chat" nor "Always" unless Settings allows it (approval-policy.mjs). A description longer than
// Capiz shows (MAX_DESCRIPTION_CHARS) can only be rejected (rck6-2).

import {
  buildEditDiff,
  diffRowPrefix,
  encodeMultiSelectAnswer,
  formatCountdown,
  MAX_COMMAND_CHARS,
  MAX_DESCRIPTION_CHARS,
  MAX_DIFF_ROWS,
  MAX_EDIT_CHARS,
  MAX_EDIT_PATH_CHARS,
  MAX_EDIT_PATHS,
  PROMPT_KINDS,
} from './gateway-prompts.mjs';
import { IS_CAPIZ } from './studio-native.mjs';
import { describeCommand, inkCheckCandidates, revealSegments } from './text-safety.mjs';
import { approvalPolicy, onApprovalPolicyChange, riskyNarrowsChoices } from './approval-policy.mjs';

/** sec-fix5 (strict rule): one approval field other than the command (an edit's path, a diff line, the description).
 *  `clipped`: a diff line cut by buildEditDiff, whose last character is the "…" Capiz added (not source text: left out
 *  here; the card adds its own "⟦+N more characters⟧" chip). */
function describeField(text, oneLine = false, clipped = false, hermes = false) {
  const source = clipped && String(text).endsWith('\u2026') ? String(text).slice(0, -1) : text;
  return revealSegments(source, { strict: true, oneLine, hermes });
}

/** sec-fix6: more marked pieces (marks, chips, flags) than this in one field: it wraps at any character (`is-dense`). */
const DENSE_PIECES = 128;

/** A limit as the notes show it (100,000). */
const grouped = (value) => Number(value).toLocaleString('en-US');

/** sec-fix6: the request's description is Hermes' display copy (redacted, hidden characters escaped): drawn strictly,
 *  with Hermes' markers flagged and counted. */
function describeReason(entry) {
  return describeField(entry.description || '', false, false, true);
}

/** sec-fix5: a diff's gap row ("…") is Capiz's own text, not source text: drawn as is, not marked or counted. */
function studioGap(row) {
  return { segments: [{ text: row.text, chip: false }], nonAscii: 0, count: 0, lookalikeShell: 0, lookalikeLetters: 0 };
}

const APPROVAL_LABEL_KEYS = Object.freeze({
  once: 'browser_control.approve_once',
  session: 'ui.session.f7f1997c',
  always: 'ui.always',
  deny: 'browser_control.reject',
});

// Capiz: visible copy says "chat", not "session" (the gateway's 'session' choice lasts for
// this chat).
const NATIVE_APPROVAL_LABEL_KEYS = Object.freeze({ ...APPROVAL_LABEL_KEYS, session: 'exec_approval.choice_chat' });

function isEditingField(element) {
  const tag = String(element?.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || element?.isContentEditable === true;
}

export function createPromptCard({ container, t, controller, now = () => Date.now(), native = IS_CAPIZ }) {
  const doc = container.ownerDocument;
  // Clarify answers survive a re-render (a status change, a queued request).
  const drafts = new Map();
  let renderedKey = '';
  let renderedSignature = '';
  let countdownNode = null;
  // Security round (sec-agent-5): long commands start collapsed; Allow stays off until the person opened all of it.
  const expandedCommands = new Set();
  // Security round 2 (rck-1): commands whose box overflowed when drawn (narrow card, long words, padding the text checks
  // did not catch) get the same "Show all" step as long ones, so nothing can sit unseen below the fold.
  const overflowedCommands = new Set();
  let lastSnapshot = null;
  let sizeWatch = null;
  // Security round 4 (sec-fix4, rck3-1): characters the card's own font draws as nothing (checked with a canvas in that
  // font, per command): they are marked and count as padding like U+FFFC. A command with more distinct characters than
  // the check takes is treated like an overflowing one ("Show all", once only).
  const glyphless = new Map();
  const inkChecked = new Set();
  const inkUnchecked = new Set();
  const inkCache = new Map();
  let inkContext;
  // Security round 4 (sec-fix4, rck3-2): Allow works only once every part of the command box has been on screen (the
  // expanded box scrolls; a short window can clip the card). Per card: the box's geometry and the parts seen so far.
  const coverage = new Map();
  let coverageWatch = [];

  function needsOpening(entry, info) {
    return Boolean(info && (info.needsExpand || overflowedCommands.has(entry.key) || inkUnchecked.has(entry.key)));
  }

  // sec-fix6: what describe() found, per card (commands can now be 100,000 characters and describe() runs on every
  // scroll of the box): recomputed only when the command, the description or the glyphless set changes.
  const described = new Map();
  function describe(entry) {
    const blank = glyphless.get(entry.key);
    const cached = described.get(entry.key);
    if (cached && cached.command === entry.command && cached.description === entry.description && cached.blank === (blank?.size || 0)) return cached.info;
    const info = describeUncached(entry, blank);
    described.delete(entry.key);
    described.set(entry.key, { command: entry.command, description: entry.description, blank: blank?.size || 0, info });
    while (described.size > 8) described.delete(described.keys().next().value);
    return info;
  }

  function describeUncached(entry, blank) {
    const info = describeCommand(entry.command, { blank });
    // sec-fix5 (strict rule): the request's description is shown on the card too (Hermes puts file paths in it): any
    // character outside printable ASCII there, hidden or not, also makes the card once only. sec-fix6: so does any of
    // Hermes' markers there (a secret it replaced, an escape for a hidden character).
    info.reason = describeReason(entry);
    // sec-fix7: and so does any place in it where Hermes may have deleted text without a marker (a site).
    if (info.reason.nonAscii > 0 || info.reason.count > 0 || info.reason.redactions > 0 || info.reason.escapes > 0
      || info.reason.sites > 0) info.onceOnly = true;
    return info;
  }

  const INK_CELL = 48;
  const INK_COLUMNS = 16;
  const INK_BATCH = INK_COLUMNS * INK_COLUMNS;

  /** The characters of `chars` that leave no ink in `family` (canvas, 16 px, each clipped to its own cell); null when
   *  there is no canvas to draw on (no layout engine). Results are cached per font once web fonts have loaded. */
  function drawsNothing(chars, family) {
    if (inkContext === undefined) {
      inkContext = null;
      try {
        const canvas = doc.createElement('canvas');
        canvas.width = INK_CELL * INK_COLUMNS;
        canvas.height = INK_CELL * INK_COLUMNS;
        const context = canvas.getContext?.('2d', { willReadFrequently: true });
        if (context && typeof context.fillText === 'function' && typeof context.getImageData === 'function') inkContext = context;
      } catch {
        inkContext = null;
      }
    }
    const context = inkContext;
    if (!context) return null;
    const font = `16px ${family}`;
    let known = inkCache.get(font);
    if (!known) {
      known = new Map();
      if (!doc.fonts || doc.fonts.status === 'loaded') inkCache.set(font, known);
    }
    const todo = chars.filter((char) => !known.has(char));
    const width = INK_CELL * INK_COLUMNS;
    for (let start = 0; start < todo.length; start += INK_BATCH) {
      const batch = todo.slice(start, start + INK_BATCH);
      context.clearRect(0, 0, width, width);
      context.font = font;
      context.textBaseline = 'alphabetic';
      context.fillStyle = '#000';
      batch.forEach((char, index) => {
        const x = (index % INK_COLUMNS) * INK_CELL;
        const y = Math.floor(index / INK_COLUMNS) * INK_CELL;
        context.save();
        context.beginPath();
        context.rect(x, y, INK_CELL, INK_CELL);
        context.clip();
        context.fillText(char, x + 16, y + 32);
        context.restore();
      });
      const data = context.getImageData(0, 0, width, width).data;
      batch.forEach((char, index) => {
        const x0 = (index % INK_COLUMNS) * INK_CELL;
        const y0 = Math.floor(index / INK_COLUMNS) * INK_CELL;
        let ink = false;
        for (let y = y0; y < y0 + INK_CELL && !ink; y += 1) {
          let offset = (y * width + x0) * 4 + 3;
          for (let x = 0; x < INK_CELL; x += 1, offset += 4) if (data[offset] > 40) { ink = true; break; }
        }
        known.set(char, !ink);
      });
    }
    return new Set(chars.filter((char) => known.get(char)));
  }

  /** After drawing: checks the command's characters in the box's real font. True when it found new characters that draw
   *  nothing (or too many to check), so the card is rebuilt with them marked. */
  function checkInk(entry) {
    if (entry.kind !== PROMPT_KINDS.approval || entry.edit || inkChecked.has(entry.key)) return false;
    const code = container.querySelector?.('.agent-prompt-command');
    const family = code ? doc.defaultView?.getComputedStyle?.(code)?.fontFamily : '';
    if (!family) return false;   // no layout engine: nothing to check against
    const { chars, more } = inkCheckCandidates(entry.command);
    if (!chars.length && !more) { inkChecked.add(entry.key); return false; }
    const blank = drawsNothing(chars, family);
    if (blank === null) return false;
    inkChecked.add(entry.key);
    let changed = false;
    if (more && !inkUnchecked.has(entry.key)) { inkUnchecked.add(entry.key); changed = true; }
    if (blank.size) {
      glyphless.set(entry.key, new Set([...(glyphless.get(entry.key) || []), ...blank]));
      changed = true;
    }
    return changed;
  }

  /** The box whose text must have been on screen before Allow works: the command, or an edit approval's diff. */
  function watchedBox(entry) {
    return container.querySelector?.(entry.edit ? '.agent-prompt-diff' : '.agent-prompt-command') || null;
  }

  /** The command box's scroll geometry and the part of it on screen now (clipped by every clipping ancestor and the
   *  window), in the box's own content coordinates. null when there is no layout engine to ask. */
  function measureCommand(code) {
    const view = doc.defaultView;
    if (!code || typeof code.getBoundingClientRect !== 'function' || typeof view?.getComputedStyle !== 'function') return null;
    const scrollHeight = Number(code.scrollHeight);
    const clientHeight = Number(code.clientHeight);
    const clientWidth = Number(code.clientWidth);
    const scrollWidth = Number(code.scrollWidth);
    const scrollTop = Number(code.scrollTop) || 0;
    if (![scrollHeight, clientHeight, clientWidth, scrollWidth].every(Number.isFinite)) return null;
    const result = { geometry: `${clientWidth}x${scrollHeight}`, scrollHeight, scrollTop, overflowX: scrollWidth > clientWidth + 2, band: null };
    if (doc.visibilityState === 'hidden' || clientHeight <= 0) return result;
    const own = view.getComputedStyle(code);
    if (own?.visibility === 'hidden') return result;
    const rect = code.getBoundingClientRect();
    const top = rect.top + (Number(code.clientTop) || 0);
    let visibleTop = top;
    let visibleBottom = top + clientHeight;
    // sec-fix8 (rck7-1): the box's width must be on screen too. A card made wider than the window (a description with a
    // long unbroken run used to do that) had the end of each command line drawn past the clipping edge while the box
    // itself had no horizontal overflow of its own.
    const left = rect.left + (Number(code.clientLeft) || 0);
    let visibleLeft = left;
    let visibleRight = left + clientWidth;
    for (let node = code.parentElement; node && node !== doc.documentElement; node = node.parentElement) {
      const style = view.getComputedStyle(node);
      if (!style || style.display === 'none') return result;
      if (style.display === 'contents') continue;
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        const box = node.getBoundingClientRect();
        const boxTop = box.top + (Number(node.clientTop) || 0);
        visibleTop = Math.max(visibleTop, boxTop);
        visibleBottom = Math.min(visibleBottom, boxTop + (Number(node.clientHeight) || 0));
        const boxLeft = box.left + (Number(node.clientLeft) || 0);
        visibleLeft = Math.max(visibleLeft, boxLeft);
        visibleRight = Math.min(visibleRight, boxLeft + (Number(node.clientWidth) || 0));
      }
    }
    visibleTop = Math.max(visibleTop, 0);
    visibleLeft = Math.max(visibleLeft, 0);
    const innerHeight = Number(view.innerHeight);
    if (Number.isFinite(innerHeight) && innerHeight > 0) visibleBottom = Math.min(visibleBottom, innerHeight);
    const innerWidth = Number(view.innerWidth);
    if (Number.isFinite(innerWidth) && innerWidth > 0) visibleRight = Math.min(visibleRight, innerWidth);
    // Cut off at either side (more than 2 px): nothing of it counts as seen now, and Allow stays off while it is.
    result.clippedX = visibleLeft > left + 2 || visibleRight < left + clientWidth - 2;
    if (!result.clippedX && visibleBottom - visibleTop >= 1) result.band = [scrollTop + (visibleTop - top), scrollTop + (visibleBottom - top)];
    return result;
  }

  /** Records what is on screen now; true once the whole box (top to bottom, nothing to the side) has been on screen.
   *  sec-fix8 (rck7-1): the request's description counts too (Hermes fills it with agent-chosen paths and plugin text,
   *  and a long one scrolls inside the card): Allow waits until both have been on screen whole. */
  function commandSeen(entry) {
    const main = boxSeen(entry, watchedBox(entry), entry.key);
    const reason = container.querySelector?.('.agent-prompt-reason');
    const described = reason ? boxSeen(entry, reason, `${entry.key}\u0000reason`, true) : true;
    return main && described;
  }

  function boxSeen(entry, box, slot, optional = false) {
    const measured = measureCommand(box);
    if (!measured) return true;   // no layout engine (tests): the text checks and the Show all step stand alone
    // An empty or undrawn description (no height of its own) has nothing to see.
    if (optional && !(measured.scrollHeight > 0)) return true;
    let state = coverage.get(slot);
    if (!state || state.geometry !== measured.geometry) {
      state = { geometry: measured.geometry, ranges: [], scrollTop: 0 };
      coverage.set(slot, state);
    }
    state.scrollTop = measured.scrollTop;
    if (measured.band) {
      const merged = [];
      for (const range of [...state.ranges, measured.band].sort((a, b) => a[0] - b[0])) {
        const last = merged[merged.length - 1];
        if (last && range[0] <= last[1] + 2) last[1] = Math.max(last[1], range[1]);
        else merged.push([...range]);
      }
      state.ranges = merged;
    }
    const first = state.ranges[0];
    // sec-fix8 (rck7-1): and nothing of its width is cut off by the window or a clipping ancestor right now.
    return !measured.overflowX && !measured.clippedX && Boolean(first) && first[0] <= 2 && first[1] >= measured.scrollHeight - 2;
  }

  /** True when Allow may be used now: the command was opened (if it needed "Show all") and all of it has been seen. */
  function allowReady(entry) {
    if (entry.kind !== PROMPT_KINDS.approval) return true;
    if (!entry.edit && needsOpening(entry, describe(entry)) && !expandedCommands.has(entry.key)) return false;
    return commandSeen(entry);
  }

  /** Turns Allow on or off in place (no rebuild, so the box keeps its scroll position) and shows the scroll hint. */
  function syncAllow(entry) {
    if (entry.kind !== PROMPT_KINDS.approval || !entry.actionable) return;
    // An edit approval's diff box scrolls too (14em): the same rule, without a "Show all" step.
    const unread = !entry.edit && needsOpening(entry, describe(entry)) && !expandedCommands.has(entry.key);
    const seen = unread ? false : commandSeen(entry);
    const busy = entry.status === 'answering';
    for (const node of container.querySelectorAll?.('[data-choice]') || []) {
      if (node.dataset?.choice === 'deny') continue;
      node.disabled = busy || unread || !seen;
      node.title = unread ? t('exec_approval.command_read_first')
        : (seen ? '' : t(entry.edit ? 'exec_approval.edit_scroll_first' : 'exec_approval.command_scroll_first'));
    }
    const hint = container.querySelector?.('.agent-prompt-scroll-hint');
    // sec-fix6: a card that offers only Reject has no Allow to turn on: no scroll hint.
    if (hint) hint.hidden = unread || seen || cannotShowAll(entry);
  }

  function watchCoverage(entry) {
    for (const stop of coverageWatch.splice(0)) stop();
    const code = watchedBox(entry);
    if (!code || entry.kind !== PROMPT_KINDS.approval || typeof code.addEventListener !== 'function') return;
    const update = () => syncAllow(entry);
    // A closed <details> hides the diff: opening or closing it changes what can be seen.
    const details = entry.edit ? container.querySelector?.('.agent-prompt-edit') : null;
    if (details?.addEventListener) {
      details.addEventListener('toggle', update);
      coverageWatch.push(() => details.removeEventListener?.('toggle', update));
    }
    const view = doc.defaultView;
    code.addEventListener('scroll', update, { passive: true });
    coverageWatch.push(() => code.removeEventListener?.('scroll', update));
    // sec-fix8 (rck7-1): a long request scrolls inside the card itself (its height is capped to the window).
    container.addEventListener?.('scroll', update, { passive: true });
    coverageWatch.push(() => container.removeEventListener?.('scroll', update));
    view?.addEventListener?.('resize', update);
    coverageWatch.push(() => view?.removeEventListener?.('resize', update));
    doc.addEventListener?.('visibilitychange', update);
    coverageWatch.push(() => doc.removeEventListener?.('visibilitychange', update));
    const Observer = view?.IntersectionObserver;
    if (typeof Observer === 'function') {
      const observer = new Observer(update, { threshold: [0, 0.25, 0.5, 0.75, 1] });
      observer.observe(code);
      const reason = container.querySelector?.('.agent-prompt-reason');
      if (reason) observer.observe(reason);
      coverageWatch.push(() => observer.disconnect());
    }
  }

  // Web fonts that finish loading can change which characters draw nothing: check the shown card again.
  const onFontsLoaded = () => {
    inkChecked.clear();
    inkCache.clear();
    if (lastSnapshot && renderedKey) {
      renderedSignature = '';
      render(lastSnapshot);
    }
  };
  doc.fonts?.addEventListener?.('loadingdone', onFontsLoaded);

  function el(tag, className = '', text = '') {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  /** sec-fix5 (strict rule): the title and VoiceOver label of a marked run: the characters, their code points, and what
   *  the look-alike table says about them (an explanation only: every non-ASCII character is marked). */
  function markLabel(segment) {
    const codes = segment.codePoints || [];
    const shown = codes.length > 24 ? `${codes.slice(0, 24).join(' ')} …` : codes.join(' ');
    const parts = [t('exec_approval.mark_label', { text: segment.text, codes: shown, count: codes.length })];
    const single = codes.length === 1;
    const chars = (segment.shellTargets || []).join(' ');
    if (segment.lookShell) parts.push(single ? t('exec_approval.mark_looks_shell', { chars }) : t('exec_approval.mark_looks_shell_some', { count: segment.lookShell, chars }));
    if (segment.lookLetter) parts.push(single ? t('exec_approval.mark_looks_letter') : t('exec_approval.mark_looks_letter_some', { count: segment.lookLetter }));
    return parts.join(' ');
  }

  // Security round 3 (sec-fix3, rck2-1): markers Capiz wrote (⟦U+…⟧, ⟦N spaces⟧, ⟦N blank lines⟧) are drawn as chips,
  // so they stand out from the command and a literal "⟦…⟧" typed into a command stays plain text.
  // sec-fix5 (strict rule): characters outside printable ASCII that are not hidden are drawn as themselves in a marked,
  // isolated chip (`span.agent-prompt-nonascii`, role img, code points in its title and label).
  function fillSegments(node, segments) {
    // sec-fix6: a field with many marked pieces wraps at any character (`is-dense`: CSS line-break: anywhere). WebKit lays
    // out a long run with no break opportunity split over thousands of inline elements in quadratic time (4,000 marks in
    // "aéaé…" took 1.4 s, 8,000 took 5.4 s, per layout), which an agent could use to freeze the window.
    let pieces = 0;
    for (const segment of segments) if (segment.chip || segment.mark || segment.flag) pieces += 1;
    if (pieces > DENSE_PIECES) node.className = `${node.className} is-dense`.trim();
    for (const segment of segments) {
      if (!segment.text) continue;
      if (segment.mark) {
        const mark = el('span', 'agent-prompt-nonascii', segment.text);
        const label = markLabel(segment);
        mark.title = label;
        mark.setAttribute('role', 'img');
        mark.setAttribute('aria-label', label);
        mark.setAttribute('dir', 'ltr');
        node.append(mark);
        continue;
      }
      if (segment.flag) {
        // sec-fix6 (rck5-1, rck5-2): text Hermes put in place of hidden content (a secret it replaced, an escape it
        // wrote for a hidden character): drawn as itself in a flag whose title and VoiceOver label say what it may hide.
        const flag = el('span', `agent-prompt-flag is-${segment.flag}`, segment.text);
        const label = segment.flag === 'escape'
          ? t('exec_approval.flag_escape', { text: segment.text, code: segment.codePoint || '' })
          : t('exec_approval.flag_redacted', { text: segment.text });
        flag.title = label;
        flag.setAttribute('role', 'img');
        flag.setAttribute('aria-label', label);
        flag.setAttribute('dir', 'ltr');
        node.append(flag);
        continue;
      }
      if (segment.chip && segment.site) {
        // sec-fix7 (rck6-1): a place where Hermes may have deleted text (a secret value, with its quotes and line breaks)
        // without leaving a marker: an amber chip Capiz inserts there, with what it may hide in its title and label.
        const chip = el('span', 'agent-prompt-chip is-site', t('exec_approval.site_chip'));
        const label = t('exec_approval.site_label', { key: String(segment.key || '').slice(0, 60) });
        chip.title = label;
        chip.setAttribute('role', 'img');
        chip.setAttribute('aria-label', label);
        chip.setAttribute('dir', 'ltr');
        node.append(chip);
        continue;
      }
      node.append(el('span', segment.chip ? 'agent-prompt-chip' : '', segment.text));
    }
    return node;
  }

  /** sec-fix5: a node that draws an approval field strictly left to right. */
  function ltr(node) {
    node.setAttribute('dir', 'ltr');
    return node;
  }

  function button(label, className, onClick, { disabled = false, choice = '' } = {}) {
    const node = el('button', className, label);
    node.type = 'button';
    node.disabled = disabled;
    if (choice) node.dataset.choice = choice;
    node.addEventListener('click', onClick);
    return node;
  }

  function draftFor(entry) {
    let draft = drafts.get(entry.key);
    if (!draft) {
      draft = { text: {}, picks: {} };
      drafts.set(entry.key, draft);
    }
    return draft;
  }

  function header(kickerKey, titleKey) {
    const wrap = el('div', 'agent-prompt-head');
    wrap.append(el('span', 'agent-prompt-kicker', t(kickerKey)), el('strong', 'agent-prompt-title', t(titleKey)));
    return wrap;
  }

  // Capiz: one heading only. A clarify card shows a small eyebrow and uses the question
  // itself as the title; an approval card shows just its title.
  function nativeHeader({ kickerKey = '', titleText = '' } = {}) {
    const wrap = el('div', 'agent-prompt-head');
    if (kickerKey) wrap.append(el('span', 'agent-prompt-kicker', t(kickerKey)));
    if (titleText) {
      const title = el('strong', 'agent-prompt-title', titleText);
      title.setAttribute('role', 'heading');
      title.setAttribute('aria-level', '2');
      wrap.append(title);
    }
    return wrap;
  }

  /** sec-fix5 (strict rule, rck4-4): what an edit approval shows, with the strict rule's counts: the file path (one line,
   *  marked like a command) and every diff line. sec-fix6: every file the edit touches (rck5-3), every diff line whole
   *  (no clipping) up to MAX_DIFF_ROWS rows, and whether anything could not be shown (`cut`: the card then offers only
   *  Reject: rck5-5). Cached per edit object (the card asks several times per draw). */
  const editShown = new WeakMap();
  function describeEdit(edit) {
    const cached = editShown.get(edit);
    if (cached) return cached;
    const diff = buildEditDiff(edit.oldText, edit.newText, { maxLines: MAX_DIFF_ROWS, maxLineLength: Infinity });
    const files = (Array.isArray(edit.files) && edit.files.length ? edit.files : [edit.path || '']).map((file) => describeField(file, true));
    const path = files[0];
    const rows = diff.rows.map((row) => ({ row, info: row.kind === 'gap' ? studioGap(row) : describeField(row.text, false, Boolean(row.clipped)) }));
    const sum = (key) => files.reduce((total, item) => total + item[key], 0) + rows.reduce((total, item) => total + item.info[key], 0);
    const shown = {
      diff, path, files, rows,
      nonAscii: sum('nonAscii'), hidden: sum('count'),
      listedShell: sum('lookalikeShell'), listedLetters: sum('lookalikeLetters'),
      tooLong: Boolean(diff.truncated || edit.truncated),
      pathsCut: Boolean(edit.pathsCut),
    };
    shown.cut = shown.tooLong || shown.pathsCut;
    editShown.set(edit, shown);
    return shown;
  }

  /** sec-fix6 (rck5-5, rck5-3): true when the card can't show all of what would run or be written: a command longer than
   *  Capiz keeps, an edit whose text, diff or file names don't fit. Such a request can only be rejected. */
  function cannotShowAll(entry) {
    if (entry.kind !== PROMPT_KINDS.approval) return false;
    // sec-fix7 (rck6-2): a description longer than the card shows, too.
    if (entry.descriptionTruncated) return true;
    if (entry.edit) return describeEdit(entry.edit).cut;
    return Boolean(entry.commandTruncated);
  }

  function diffBlock(edit, shown = describeEdit(edit)) {
    const details = el('details', 'agent-prompt-edit');
    details.open = true;
    const { diff } = shown;
    const several = shown.files.length > 1;
    // sec-fix5 (rck4-4): the path is drawn like a command (hidden characters as chips, every other non-ASCII character
    // marked, left to right), never as raw text where bidi controls or zero-width characters could disguise it.
    // sec-fix6 (rck5-3): an edit of several files says how many, and names each of them as the first rows of the diff
    // box (whose every part must have been on screen before Allow works), one file per row, each whole.
    const summary = el('summary', '', several ? t('exec_approval.edit_files_title', { count: shown.files.length }) : t('exec_approval.edit_title'));
    if (!several && (edit.files?.[0] || edit.path)) {
      summary.append(el('span', '', ': '));
      summary.append(fillSegments(ltr(el('span', 'agent-prompt-path')), shown.path.segments));
    }
    const pre = ltr(el('pre', 'agent-prompt-diff'));
    if (several) {
      for (const file of shown.files) {
        const line = ltr(el('span', 'agent-prompt-diff-row is-file'));
        line.append(el('span', 'agent-prompt-file-label', `${t('exec_approval.edit_file_row')} `));
        line.append(fillSegments(ltr(el('span', 'agent-prompt-path')), file.segments));
        pre.append(line);
      }
    }
    for (const { row, info } of shown.rows) {
      const line = ltr(el('span', `agent-prompt-diff-row is-${row.kind}${row.clipped ? ' is-clipped' : ''}`));
      // Security round: hidden characters in a diff line are shown as ⟦U+…⟧ chips (sec-fix3: classified by Unicode
      // property), and a clipped line says so. sec-fix5: every other non-ASCII character is marked (strict rule).
      line.append(el('span', '', diffRowPrefix(row.kind)));
      fillSegments(line, info.segments);
      if (row.clipped) line.append(el('span', 'agent-prompt-chip', `⟦+${row.clipped} more characters⟧`));
      pre.append(line);
    }
    if (!diff.rows.length && !several) pre.append(fillSegments(ltr(el('span', 'agent-prompt-diff-row is-gap')), shown.path.segments));
    details.append(summary, pre);
    // sec-fix6 (rck5-5, rck5-3): what can't be shown is said, and the card then offers only Reject.
    if (shown.tooLong) details.append(el('small', 'agent-prompt-note', t('exec_approval.edit_too_long', { rows: grouped(MAX_DIFF_ROWS), chars: grouped(MAX_EDIT_CHARS) })));
    if (shown.pathsCut) details.append(el('small', 'agent-prompt-note', t('exec_approval.edit_paths_too_long', { chars: grouped(MAX_EDIT_PATH_CHARS), count: MAX_EDIT_PATHS })));
    return details;
  }

  /** sec-fix5 (strict rule): the plain-language warnings for characters outside printable ASCII in any approval field. */
  function strictWarnings(counts) {
    const warnings = [];
    const visible = Math.max(0, counts.nonAscii - counts.hidden);
    if (visible) warnings.push(t('exec_approval.command_non_ascii', { count: visible }));
    if (counts.listedShell) warnings.push(t('exec_approval.command_lookalike_syntax', { count: counts.listedShell }));
    if (counts.listedLetters) warnings.push(t('exec_approval.command_lookalike_letters', { count: counts.listedLetters }));
    return warnings;
  }

  /** sec-fix6 (rck5-1, rck5-2): the warnings for Hermes' own markers in the command and the description. sec-fix7
   *  (rck6-1): first, the places where Hermes may have deleted text without any marker. */
  function hermesWarnings(counts) {
    const warnings = [];
    if (counts.sites) warnings.push(t('exec_approval.command_sites', { count: counts.sites }));
    if (counts.redactions) warnings.push(t('exec_approval.command_redacted', { count: counts.redactions }));
    if (counts.escapes) warnings.push(t('exec_approval.command_escapes', { count: counts.escapes }));
    return warnings;
  }

  function appendWarnings(frag, warnings) {
    if (!warnings.length) return;
    const warning = el('span', 'agent-prompt-warning', warnings.join(' '));
    warning.setAttribute('role', 'note');
    frag.append(warning);
  }

  function buildApproval(entry) {
    const frag = doc.createDocumentFragment();
    frag.append(native
      ? nativeHeader({ titleText: t('exec_approval.title') })
      : header('exec_approval.kicker', 'exec_approval.title'));
    const reason = describeReason(entry);
    if (entry.edit) {
      const shown = describeEdit(entry.edit);
      frag.append(diffBlock(entry.edit, shown));
      // sec-fix4 (rck3-2): shown while part of the diff has not been on screen yet (Allow stays off until then).
      const scrollHint = el('span', 'agent-prompt-scroll-hint', t('exec_approval.edit_scroll_first'));
      scrollHint.setAttribute('role', 'note');
      scrollHint.hidden = true;
      frag.append(scrollHint);
      // sec-fix5 (strict rule, rck4-4): the path, the diff and the description are checked like a command.
      const hidden = shown.hidden + reason.count;
      const warnings = hermesWarnings({ sites: reason.sites, redactions: reason.redactions, escapes: reason.escapes });
      if (hidden) warnings.push(t('exec_approval.command_hidden', { count: hidden }));
      warnings.push(...strictWarnings({
        nonAscii: shown.nonAscii + reason.nonAscii, hidden,
        listedShell: shown.listedShell + reason.lookalikeShell, listedLetters: shown.listedLetters + reason.lookalikeLetters,
      }));
      appendWarnings(frag, warnings);
    } else {
      // Security round (sec-agent-5): the command as it will run, made visible: hidden characters marked, long blank
      // runs collapsed, the real line count and warnings shown, and a long command collapsed until opened.
      const info = describe(entry);
      const gated = needsOpening(entry, info);
      const expanded = !gated || expandedCommands.has(entry.key);
      const code = ltr(el('code', `agent-prompt-command${gated ? (expanded ? ' is-expanded' : ' is-collapsed') : ''}`));
      // sec-fix5 (strict rule): chips and marks are separate elements; plain ASCII stays one text node. sec-fix6: so are
      // flags (Hermes' markers).
      if (info.segments.some((segment) => segment.chip || segment.mark || segment.flag)) fillSegments(code, info.segments);
      else code.textContent = info.display;
      // sec-fix4 (rck3-2): an opened box can be scrolled with the keyboard too.
      if (gated && expanded) code.tabIndex = 0;
      frag.append(code);
      // sec-fix4 (rck3-2): shown while part of the command has not been on screen yet (Allow stays off until then).
      const scrollHint = el('span', 'agent-prompt-scroll-hint', t('exec_approval.command_scroll_first'));
      scrollHint.setAttribute('role', 'note');
      scrollHint.hidden = true;
      frag.append(scrollHint);
      // sec-fix6 (rck5-1, rck5-2): first, where Hermes' display copy may hide what runs.
      const warnings = hermesWarnings({
        sites: info.sites + reason.sites, redactions: info.redactions + reason.redactions, escapes: info.escapes + reason.escapes,
      });
      const hidden = info.hidden + reason.count;
      if (info.multiLine) warnings.push(t('exec_approval.command_lines', { count: info.lines }));
      if (hidden) warnings.push(t('exec_approval.command_hidden', { count: hidden }));
      if (info.longWhitespace) warnings.push(t('exec_approval.command_spaces'));
      // sec-fix5 (strict rule): any character outside printable ASCII gets the plain-language warning; the look-alike
      // table adds which of them look like ASCII letters or shell punctuation (counted wherever they stand, quoted or
      // not: rck4-2), as an explanation only.
      warnings.push(...strictWarnings({
        nonAscii: info.nonAscii + reason.nonAscii, hidden,
        listedShell: info.listedShell + reason.lookalikeShell, listedLetters: info.listedLetters + reason.lookalikeLetters,
      }));
      appendWarnings(frag, warnings);
      if (gated && !expanded) {
        frag.append(button(t('exec_approval.command_show_all', { count: info.lines }), 'secondary agent-prompt-expand', () => {
          expandedCommands.add(entry.key);
          renderedSignature = '';
          if (lastSnapshot) render(lastSnapshot);
        }));
      }
    }
    // sec-fix6 (rck5-5): a command longer than the card keeps can only be rejected; the note says why.
    if (entry.commandTruncated && !entry.edit) frag.append(el('span', 'agent-prompt-note', t('exec_approval.command_too_long', { max: grouped(MAX_COMMAND_CHARS) })));
    // sec-fix5 (strict rule): the description is drawn marked and left to right like the command.
    if (entry.description) frag.append(fillSegments(ltr(el('span', 'agent-prompt-reason')), reason.segments));
    // sec-fix7 (rck6-2): a description longer than the card shows can only be rejected; the note says why.
    if (entry.descriptionTruncated) frag.append(el('span', 'agent-prompt-note', t('exec_approval.description_too_long', { max: grouped(MAX_DESCRIPTION_CHARS) })));
    frag.append(el('span', 'agent-prompt-hint', t('exec_approval.hint')));
    return frag;
  }

  /** Security round (sec-agent-5): which answers a card offers. A multi-line command (or one with hidden characters,
   *  Unicode spaces or a long whitespace run: rck-1; look-alike characters: rck3-3; or one that needed "Show all": rck3-2;
   *  since sec-fix5 ANY character outside printable ASCII in the command or the description: the strict rule) can only
   *  be allowed once: "This chat" and "Always" would cover text the person may not have read or may misread. */
  function offeredChoices(entry) {
    // sec-fix6 (rck5-5, rck5-3): what the card can't show in full can't be approved here at all.
    if (cannotShowAll(entry)) return entry.choices.filter((choice) => choice === 'deny');
    if (entry.edit) return entry.choices;
    const info = describe(entry);
    // sec-fix7 (rck6-1, defence in depth): a request Hermes marks as risky gets neither "This chat" nor "Always" unless
    // the person allowed that in Settings (approval-policy.mjs).
    if (!info.onceOnly && !needsOpening(entry, info) && !riskyNarrowsChoices(entry)) return entry.choices;
    return entry.choices.filter((choice) => choice !== 'session' && choice !== 'always');
  }

  /** sec-fix7: true when only the risky-request setting (no text rule) took "This chat" / "Always" away. */
  function onlyRiskyNarrowed(entry) {
    if (entry.edit || cannotShowAll(entry) || !riskyNarrowsChoices(entry)) return false;
    const info = describe(entry);
    return !info.onceOnly && !needsOpening(entry, info);
  }

  function approvalActions(entry) {
    const actions = el('div', 'agent-prompt-actions');
    const busy = entry.status === 'answering';
    const info = entry.edit ? null : describe(entry);
    // Allow stays off until a collapsed command was opened (Deny always works); syncAllow then keeps it off until every
    // part of the box has been on screen (sec-fix4, rck3-2).
    const unread = needsOpening(entry, info) && !expandedCommands.has(entry.key);
    for (const choice of offeredChoices(entry)) {
      const node = button(
        t((native ? NATIVE_APPROVAL_LABEL_KEYS : APPROVAL_LABEL_KEYS)[choice]),
        choice === 'deny' ? 'secondary agent-prompt-deny' : 'agent-prompt-allow',
        () => {
          // Security round 2 (rck-1): last check before allowing: a box that overflows unopened gets "Show all" first.
          if (choice !== 'deny' && gateIfOverflowing(entry)) return;
          // sec-fix4 (rck3-2): and all of the command must have been on screen.
          if (choice !== 'deny' && !allowReady(entry)) { syncAllow(entry); return; }
          void controller.answerApproval(entry.key, choice);
        },
        { disabled: busy || (unread && choice !== 'deny'), choice },
      );
      if (unread && choice !== 'deny') node.title = t('exec_approval.command_read_first');
      actions.append(node);
    }
    return actions;
  }

  function answersFor(entry, draft) {
    const answers = {};
    for (const question of entry.questions) {
      const typed = String(draft.text[question.qid] || '').trim();
      const picks = [...(draft.picks[question.qid] || [])];
      if (question.multiSelect) {
        const labels = typed ? [...picks, typed] : picks;
        answers[question.qid] = labels.length ? encodeMultiSelectAnswer(labels) : null;
      } else {
        answers[question.qid] = typed || picks[0] || null;
      }
    }
    return answers;
  }

  function hasAnyAnswer(answers) {
    return Object.values(answers).some((value) => typeof value === 'string' && value !== '');
  }

  function buildClarify(entry) {
    const draft = draftFor(entry);
    const frag = doc.createDocumentFragment();
    // Capiz: with one question, that question is the card's title.
    const questionAsTitle = native && entry.questions.length === 1;
    frag.append(native
      ? nativeHeader({ kickerKey: 'clarify.eyebrow', titleText: questionAsTitle ? entry.questions[0].question : '' })
      : header('clarify.kicker', 'clarify.title'));
    const busy = entry.status === 'answering';
    const interactive = entry.actionable && !busy;
    const single = entry.questions.length === 1 && !entry.questions[0].multiSelect;
    const submit = () => {
      const answers = answersFor(entry, draft);
      if (!hasAnyAnswer(answers)) return;
      void controller.answerClarify(entry.key, answers);
    };
    for (const question of entry.questions) {
      const block = el('div', 'agent-prompt-question');
      if (!questionAsTitle) block.append(el('p', 'agent-prompt-question-text', question.question));
      const picks = new Set(draft.picks[question.qid] || []);
      if (question.choices.length) {
        const list = el('div', 'agent-prompt-choices');
        for (const label of question.choices) {
          const choiceNode = button(label, `secondary agent-prompt-choice${picks.has(label) ? ' is-selected' : ''}`, () => {
            if (question.multiSelect) {
              if (picks.has(label)) picks.delete(label); else picks.add(label);
            } else {
              picks.clear();
              picks.add(label);
              draft.text[question.qid] = '';
            }
            draft.picks[question.qid] = new Set(picks);
            if (single && interactive) {
              submit();
              return;
            }
            choiceNode.classList.toggle('is-selected', picks.has(label));
            choiceNode.setAttribute('aria-pressed', String(picks.has(label)));
            if (!question.multiSelect) {
              for (const sibling of list.children) {
                if (sibling !== choiceNode) {
                  sibling.classList.remove('is-selected');
                  sibling.setAttribute('aria-pressed', 'false');
                }
              }
            }
          }, { disabled: !interactive });
          choiceNode.setAttribute('aria-pressed', String(picks.has(label)));
          list.append(choiceNode);
        }
        block.append(list);
        if (question.multiSelect) block.append(el('small', 'agent-prompt-note', t('clarify.multi_hint')));
      }
      const input = el('input', 'agent-prompt-input');
      input.type = 'text';
      input.maxLength = 4000;
      input.placeholder = t('clarify.placeholder');
      input.setAttribute('aria-label', question.question);
      input.value = draft.text[question.qid] || '';
      input.disabled = !interactive;
      input.addEventListener('input', () => {
        draft.text[question.qid] = input.value;
        if (input.value && !question.multiSelect) draft.picks[question.qid] = new Set();
      });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault();
          submit();
        }
      });
      block.append(input);
      frag.append(block);
    }
    return { frag, submit, draft };
  }

  function buildSignature(entry, snapshot) {
    return JSON.stringify([
      entry.key, entry.status, entry.error, entry.errorReasonKey || '', entry.actionable,
      Math.max(0, snapshot.visible.length - 1),
      // sec-fix7: the card is rebuilt when the risky-request setting changes.
      approvalPolicy().offerAlwaysRisky,
    ]);
  }

  // Capiz: the answer could not be delivered. Says so plainly, with a short reason.
  function nativeFailure(entry) {
    const failure = el('div', 'agent-prompt-error');
    failure.setAttribute('role', 'alert');
    failure.append(el('span', 'agent-prompt-error-title', t(
      entry.kind === PROMPT_KINDS.clarify ? 'clarify.not_received' : 'exec_approval.not_received',
    )));
    const reason = entry.errorReasonKey ? t(entry.errorReasonKey) : entry.error;
    if (reason && reason !== 'failed') failure.append(el('span', 'agent-prompt-error-reason', reason));
    return failure;
  }

  function skipClarify(entry) {
    const skipped = {};
    for (const question of entry.questions) skipped[question.qid] = null;
    void controller.answerClarify(entry.key, skipped);
  }

  function rebuild(entry, snapshot, firstForKey) {
    const body = el('div', 'agent-prompt-body');
    container.dataset.kind = entry.kind;
    container.dataset.status = entry.status;
    countdownNode = null;
    let focusTarget = null;
    if (entry.kind === PROMPT_KINDS.approval) {
      body.append(buildApproval(entry));
    } else {
      const clarify = buildClarify(entry);
      body.append(clarify.frag);
      if (entry.actionable) {
        const actions = el('div', 'agent-prompt-actions');
        const busy = entry.status === 'answering';
        actions.append(
          button(t('clarify.send'), 'agent-prompt-allow', () => clarify.submit(), { disabled: busy }),
          button(t('ui.skip'), 'secondary', () => skipClarify(entry), { disabled: busy }),
        );
        body.append(actions);
        focusTarget = body.querySelector('.agent-prompt-input');
        if (native) {
          // Capiz: Return sends (in the answer field), Esc skips; the hint says so.
          body.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape' || event.isComposing || entry.status === 'answering') return;
            event.preventDefault();
            event.stopPropagation();
            skipClarify(entry);
          });
          body.append(el('span', 'agent-prompt-keys', t('clarify.keys_hint')));
        }
      }
    }
    if (entry.hasTimeout) {
      countdownNode = el('span', 'agent-prompt-countdown');
      body.append(countdownNode);
    }
    if (entry.kind === PROMPT_KINDS.approval) {
      if (entry.actionable) {
        body.append(approvalActions(entry));
        const offered = offeredChoices(entry);
        if (offered.includes('session') || offered.includes('always')) {
          body.append(el('small', 'agent-prompt-note', t(native ? 'exec_approval.choice_help_chat' : 'exec_approval.choice_help')));
        } else if (!offered.includes('once') && entry.choices.includes('once')) {
          body.append(el('small', 'agent-prompt-note', t('exec_approval.deny_only')));
        } else if (offered.length < entry.choices.length) {
          // sec-fix7: the risky-request setting says why on its own; any text rule keeps the general note.
          body.append(el('small', 'agent-prompt-note', t(onlyRiskyNarrowed(entry) ? 'exec_approval.risky_once_only' : 'exec_approval.once_only')));
        }
        // Deny is the default: a stray Enter or Space refuses instead of allowing.
        focusTarget = body.querySelector('[data-choice="deny"]');
      }
    }
    if (!entry.actionable) {
      body.append(el('span', 'agent-prompt-note', t('exec_approval.info_only')));
      body.append(button(t('ui.close'), 'secondary', () => controller.dismiss(entry.key)));
    }
    if (entry.error && native) {
      body.append(nativeFailure(entry));
    } else if (entry.error) {
      const failure = el('span', 'agent-prompt-error', t(
        entry.kind === PROMPT_KINDS.clarify ? 'clarify.send_failed' : 'exec_approval.send_failed',
        { error: entry.error },
      ));
      failure.setAttribute('role', 'alert');
      body.append(failure);
    }
    const queued = Math.max(0, snapshot.visible.length - 1);
    if (queued) body.append(el('span', 'agent-prompt-queue', t('exec_approval.queue_more', { count: queued })));
    container.replaceChildren(body);
    if (checkInk(entry)) {
      // sec-fix4 (rck3-1): characters that draw nothing in this font: rebuild with them marked (once per card).
      rebuild(entry, snapshot, firstForKey);
      return;
    }
    if (commandOverflows(entry)) {
      // Security round 2 (rck-1): drawn taller than its box: rebuild with the "Show all" step (once per card).
      overflowedCommands.add(entry.key);
      rebuild(entry, snapshot, firstForKey);
      return;
    }
    // sec-fix4 (rck3-2): a rebuilt card (status change, queue count) keeps the box where the person had scrolled it.
    const shownCode = entry.kind === PROMPT_KINDS.approval ? watchedBox(entry) : null;
    const previous = coverage.get(entry.key);
    if (shownCode && previous?.scrollTop) shownCode.scrollTop = previous.scrollTop;
    watchCommandSize(entry);
    watchCoverage(entry);
    syncAllow(entry);
    if (firstForKey && focusTarget && !isEditingField(doc.activeElement)) {
      try {
        focusTarget.focus({ preventScroll: true });
      } catch {
        // Focus is a convenience; the card is usable without it.
      }
    }
  }

  /** True when an approval command that has no "Show all" step yet is drawn taller than its box. */
  function commandOverflows(entry) {
    if (entry.kind !== PROMPT_KINDS.approval || entry.edit || overflowedCommands.has(entry.key)) return false;
    if (needsOpening(entry, describe(entry))) return false;
    const code = container.querySelector?.('.agent-prompt-command');
    const scroll = Number(code?.scrollHeight);
    const client = Number(code?.clientHeight);
    return Number.isFinite(scroll) && Number.isFinite(client) && client > 0 && scroll > client + 1;
  }

  function gateIfOverflowing(entry) {
    if (!commandOverflows(entry)) return false;
    overflowedCommands.add(entry.key);
    renderedSignature = '';
    if (lastSnapshot) render(lastSnapshot);
    return true;
  }

  // The card can be built while its view is hidden (no size yet) or the window can get narrower later: re-check when
  // the command box changes size (an unopened box may now overflow; sec-fix4: what has been seen is measured again, and
  // a box whose text reflowed must be seen again).
  function watchCommandSize(entry) {
    sizeWatch?.disconnect();
    sizeWatch = null;
    const Observer = doc.defaultView?.ResizeObserver;
    const code = entry.kind === PROMPT_KINDS.approval ? watchedBox(entry) : null;
    if (typeof Observer !== 'function' || !code) return;
    const gated = entry.edit || needsOpening(entry, describe(entry));
    sizeWatch = new Observer(() => {
      if (!gated && gateIfOverflowing(entry)) return;
      syncAllow(entry);
    });
    sizeWatch.observe(code);
  }

  function updateCountdown(entry, current) {
    if (!countdownNode) return;
    countdownNode.textContent = t('exec_approval.countdown', { time: formatCountdown(entry.deadline - current) });
  }

  function render(snapshot) {
    lastSnapshot = snapshot;
    const entry = snapshot?.visible?.[0];
    if (!entry) {
      if (renderedKey) {
        sizeWatch?.disconnect();
        sizeWatch = null;
        for (const stop of coverageWatch.splice(0)) stop();
        container.replaceChildren();
        renderedKey = '';
        renderedSignature = '';
        countdownNode = null;
      }
      container.hidden = true;
      return;
    }
    // Show the card before building it: a browser will not move focus into an
    // element that is still hidden, so Deny would never take the default focus.
    container.hidden = false;
    const signature = buildSignature(entry, snapshot);
    if (signature !== renderedSignature) {
      rebuild(entry, snapshot, entry.key !== renderedKey);
      renderedKey = entry.key;
      renderedSignature = signature;
    }
    updateCountdown(entry, snapshot.now ?? now());
  }

  const unsubscribe = controller.subscribe(render);
  // sec-fix7: a change of the risky-request setting redraws the card on screen with the choices it now allows.
  const unsubscribePolicy = onApprovalPolicyChange(() => {
    renderedSignature = '';
    if (lastSnapshot) render(lastSnapshot);
  });
  return {
    render,
    destroy() {
      unsubscribe();
      unsubscribePolicy();
      sizeWatch?.disconnect();
      sizeWatch = null;
      for (const stop of coverageWatch.splice(0)) stop();
      doc.fonts?.removeEventListener?.('loadingdone', onFontsLoaded);
      container.replaceChildren();
      container.hidden = true;
    },
  };
}
