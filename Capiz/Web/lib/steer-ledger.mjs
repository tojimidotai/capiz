// Capiz: how a steer sent to a running Hermes turn ended, decided from what Hermes stored.
// Pure: no DOM, no globals, safe to unit test. sidepanel.js keeps the ledger and does the I/O.
//
// Hermes 1.0.7 (session-authority socket) sends no event about a steer, ever. What happens to one:
//   - read at a tool boundary: stored as a user row with display_kind 'steer' (marker content,
//     unwrapped in session.history) inside the same turn          -> 'applied'
//   - still unread when the turn ends normally: run as a follow-up in the SAME admission and
//     generation, stored as a PLAIN user row (no display_kind)    -> 'followup'
//     (a Stop that lands after that row was written ends the follow-up unanswered -> 'followup-stopped')
//   - still unread when the user Stops (or the gateway drops it): no row at all  -> 'dropped'
//   - handed back on the admission receipt (result.pending_steer)              -> 'returned'
//   - not stored, no Stop, and the turn ended normally: it arrived after the turn-end settle
//     (session.steer still answers 'queued' while the admission settles) and stays buffered on the
//     cached agent, which the NEXT turn reads (adopt_agent keeps it), or the follow-up depth cap
//     requeued it as a later turn                                              -> 'late'
//   - nothing could be read                                                     -> 'unknown'
// Only 'dropped', 'returned' and 'unknown' give the text back to the composer: every other state
// means Hermes stored it or still holds it, and putting it back would duplicate it on a re-send.
// A 'late' steer stays in the ledger ("carried") and is decided again when the chat's next run ends.

export const STEER_STATES = Object.freeze({
  SENT: 'sent',
  APPLIED: 'applied',
  FOLLOWUP: 'followup',
  FOLLOWUP_STOPPED: 'followup-stopped',
  DROPPED: 'dropped',
  RETURNED: 'returned',
  LATE: 'late',
  UNKNOWN: 'unknown',
});

const RETURNING_STATES = new Set([STEER_STATES.DROPPED, STEER_STATES.RETURNED, STEER_STATES.UNKNOWN]);

export function steerStateReturnsText(state = '') {
  return RETURNING_STATES.has(state);
}

export function steerStateIsFinal(state = '') {
  return Boolean(state) && state !== STEER_STATES.SENT;
}

const identity = (_role, content) => String(content ?? '');
const squash = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

export function historyRowId(row) {
  const value = row?.row_id ?? row?.rowId;
  const id = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  return Number.isInteger(id) && id >= 0 ? id : null;
}

/** The highest stored row id among `rows`, or null when none carries one. */
export function highestRowId(rows = []) {
  let best = null;
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = historyRowId(row);
    if (id !== null && (best === null || id > best)) best = id;
  }
  return best;
}

function displayMetadata(row) {
  const meta = row?.display_metadata ?? row?.displayMetadata;
  if (meta && typeof meta === 'object') return meta;
  if (typeof meta === 'string' && meta.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(meta);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** The submission id a stored prompt row carries (display_metadata.submission_id), or ''. */
export function rowSubmissionId(row) {
  return String(displayMetadata(row)?.submission_id || row?.submission_id || '').trim();
}

const isUser = (row) => String(row?.role || '').toLowerCase() === 'user';
const isAssistant = (row) => String(row?.role || '').toLowerCase() === 'assistant';
const isSteerKind = (row) => String(row?.display_kind || '').toLowerCase() === 'steer';
const isHidden = (row) => String(row?.display_kind || '').toLowerCase() === 'hidden';

/**
 * The stored rows that belong to one run, after its own prompt row.
 *   - With the run's submission id: the rows after the user row whose
 *     display_metadata.submission_id matches it.
 *   - Else (a followed run, or a projection without display_metadata): the rows whose row_id is
 *     above `anchorRowId` (the newest row id the window had when the steer was sent). The run's
 *     own prompt row is skipped when it is the first user row there (it carries a submission id,
 *     or its text is `promptText`).
 * The window ends at the next real prompt: a user row with a different submission id, or a user
 * row whose text is one of `laterPromptTexts` (a queued message sent since).
 * Returns { mode: 'submission' | 'row' | 'none', rows }.
 */
export function steerHistoryWindow(rows = [], {
  submissionId = '',
  anchorRowId = null,
  promptText = '',
  laterPromptTexts = [],
  displayText = identity,
} = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter((row) => row && typeof row === 'object');
  const shown = (row) => squash(displayText('user', row?.content ?? row?.text ?? ''));
  let ownSubmission = String(submissionId || '').trim();
  let start = -1;
  let mode = 'none';
  if (ownSubmission) {
    const at = list.findIndex((row) => isUser(row) && rowSubmissionId(row) === ownSubmission);
    if (at >= 0) {
      start = at + 1;
      mode = 'submission';
    }
  }
  if (mode === 'none' && Number.isInteger(anchorRowId) && list.some((row) => historyRowId(row) !== null)) {
    start = list.findIndex((row) => historyRowId(row) !== null && historyRowId(row) > anchorRowId);
    if (start < 0) start = list.length;
    mode = 'row';
    const prompt = squash(promptText);
    const firstUser = list.findIndex((row, index) => index >= start && isUser(row));
    const first = firstUser >= 0 ? list[firstUser] : null;
    if (first && !isSteerKind(first)) {
      // Only one run runs at a time, so the first prompt row after the anchor is the run's own prompt
      // (a followed run's prompt that was not on screen yet): skip it and take its submission id.
      if (!ownSubmission && rowSubmissionId(first)) {
        ownSubmission = rowSubmissionId(first);
        start = firstUser + 1;
      } else if (prompt && shown(first) === prompt) {
        start = firstUser + 1;
      }
    }
  }
  if (mode === 'none') return { mode, rows: [] };
  const later = new Set((Array.isArray(laterPromptTexts) ? laterPromptTexts : []).map(squash).filter(Boolean));
  let end = list.length;
  for (let index = start; index < list.length; index += 1) {
    const row = list[index];
    if (!isUser(row) || isSteerKind(row)) continue;
    const sub = rowSubmissionId(row);
    if (sub && sub !== ownSubmission) {
      end = index;
      break;
    }
    if (!sub && later.has(shown(row))) {
      end = index;
      break;
    }
  }
  return { mode, rows: list.slice(start, end) };
}

// Line-normalized text: \r\n to \n, each line trimmed, inner runs of spaces collapsed.
const lines = (value) => String(value ?? '').replace(/\r\n?/g, '\n').split('\n')
  .map((line) => line.replace(/[ \t]+/g, ' ').trim()).join('\n').trim();

export function rowHoldsSteer(rowText, steerText) {
  const row = lines(rowText);
  const steer = lines(steerText);
  if (!row || !steer) return false;
  if (row === steer) return true;
  // Hermes joins several buffered steers with '\n' into one row: match whole lines only, so a longer
  // message that merely mentions the words ("a story about tea" vs the steer "tea") is not the steer.
  return row.startsWith(`${steer}\n`) || row.endsWith(`\n${steer}`) || row.includes(`\n${steer}\n`);
}

/**
 * Classify one steer against its run's history window (steerHistoryWindow().rows).
 * Returns 'applied' | 'followup' | 'followup-stopped', or '' when the steer is not stored there.
 *   stopRequested: the user asked to stop this run;
 *   interrupted: the run's terminal message.complete said interrupted/cancelled.
 */
export function classifySteerInWindow(text = '', windowRows = [], { stopRequested = false, interrupted = false, displayText = identity } = {}) {
  const steer = lines(text);
  if (!steer) return '';
  const rows = Array.isArray(windowRows) ? windowRows : [];
  const shown = (row) => lines(displayText('user', row?.content ?? row?.text ?? ''));
  const applied = rows.find((row) => isUser(row) && isSteerKind(row) && rowHoldsSteer(shown(row), steer));
  if (applied) return STEER_STATES.APPLIED;
  const at = rows.findIndex((row) => isUser(row) && !isSteerKind(row) && rowHoldsSteer(shown(row), steer));
  if (at < 0) return '';
  if (stopRequested || interrupted) {
    const answered = rows.slice(at + 1).some((row) => isAssistant(row) && !isHidden(row)
      && squash(typeof row.content === 'string' ? row.content : row?.text ?? ''));
    if (!answered) return STEER_STATES.FOLLOWUP_STOPPED;
  }
  return STEER_STATES.FOLLOWUP;
}

function steerTextOf(value) {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(steerTextOf).filter(Boolean).join('\n');
  if (value && typeof value === 'object') return steerTextOf(value.text ?? value.content ?? '');
  return '';
}

/** The leftover steer text an admission receipt handed back (result.pending_steer), or ''. */
export function receiptPendingSteer(receipt = null) {
  if (!receipt || typeof receipt !== 'object') return '';
  return steerTextOf(receipt.result?.pending_steer ?? receipt.pending_steer ?? receipt.receipt?.result?.pending_steer ?? '');
}

export function receiptHoldsSteer(receipt, text = '') {
  return rowHoldsSteer(receiptPendingSteer(receipt), text);
}

/** A short quote of a steer for a note ("…" after 60 characters). */
export function steerQuote(text = '') {
  const flat = squash(text);
  return flat.length <= 60 ? flat : `${flat.slice(0, 57)}…`;
}

/**
 * The note shown for a decided steer ({ kind, title, detail }), or null when none is needed.
 *   carried: the steer had arrived late (decided 'late' before) and was carried into this run;
 *   uncertain: a Stop raced a run that still ended normally, so the steer may have arrived after the
 *     turn-end settle (kept by Hermes) rather than before it (dropped);
 *   returnedAlready: its text was put back in the composer before (an uncertain drop).
 */
export function steerOutcomeNotice(state = '', { stopRequested = false, carried = false, text = '', uncertain = false, returnedAlready = false } = {}) {
  if (carried && (state === STEER_STATES.APPLIED || state === STEER_STATES.FOLLOWUP)) {
    return {
      kind: returnedAlready ? 'warn' : 'ok',
      title: 'Earlier steer used',
      detail: returnedAlready
        ? `Hermes used your earlier steer (“${steerQuote(text)}”) in this reply after all. It had also been put back in the composer; remove it there if you have not sent it again.`
        : `Hermes used the steer that arrived late (“${steerQuote(text)}”) in this reply.`,
    };
  }
  // An already returned steer that the next run did not use needs no second note.
  if (returnedAlready) return null;
  if (state === STEER_STATES.DROPPED && uncertain) {
    return {
      kind: 'warn',
      title: 'Steer not used',
      detail: 'The reply finished as you pressed Stop, and Hermes did not store your steer. The text is back in the composer. If it reached Hermes only after the reply ended, Hermes may still use it with your next message; Capiz will say so if it does.',
    };
  }
  switch (state) {
    case STEER_STATES.LATE:
      return {
        kind: 'warn',
        title: 'Steer arrived late',
        detail: `Hermes got your steer (“${steerQuote(text)}”) after this reply had finished. It keeps it for your next message in this chat, so the text was not put back in the composer.`,
      };
    case STEER_STATES.FOLLOWUP_STOPPED:
      return {
        kind: 'ok',
        title: 'Steer saved, not answered',
        detail: 'Your steer reached Hermes as a follow-up message, but the run stopped before Hermes answered. It is in the chat; it was not put back in the composer.',
      };
    case STEER_STATES.RETURNED:
      return {
        kind: 'warn',
        title: 'Steer returned',
        detail: 'Hermes ended the turn before using your steer and handed it back. The text is in the composer.',
      };
    case STEER_STATES.DROPPED:
      return {
        kind: 'warn',
        title: 'Steer not used',
        detail: stopRequested
          ? 'You stopped the run before Hermes read your steer, so Hermes dropped it. The text is back in the composer.'
          : 'The run ended before Hermes read your steer. The text is back in the composer.',
      };
    case STEER_STATES.UNKNOWN:
      return {
        kind: 'warn',
        title: 'Steer status unknown',
        detail: 'Hermes did not confirm whether it used your steer. The text is back in the composer; check the chat before sending it again.',
      };
    default:
      return null;
  }
}

function errorReason(error) {
  return String(error?.data?.reason || error?.reason || error?.data?.code || '').trim().toLowerCase();
}

/**
 * The note for a steer Hermes did not take ({ kind, title, detail }). `stale` says the gateway refused
 * it as stale_generation (pass isStaleGenerationError(error)); it is also read from the error itself.
 */
export function steerSendFailureNotice(error = null, { stale = false } = {}) {
  if (error?.steerRejected === true) {
    return {
      kind: 'warn',
      title: 'Steer not delivered',
      detail: 'The run was ending, so Hermes could not take the steer. Send it as a new message when the run ends.',
    };
  }
  if (stale || errorReason(error) === 'stale_generation' || /stale[_ ]generation/i.test(String(error?.message || ''))) {
    return {
      kind: 'warn',
      title: 'Run already ended',
      detail: 'Hermes finished before the steer arrived. Your text is still in the composer.',
    };
  }
  const message = String(error?.message || error || '');
  // Messages written for the extension's status line get Mac wording; raw gateway errors a generic one.
  if (/belongs to another session/i.test(message)) {
    return {
      kind: 'warn',
      title: 'Steer failed',
      detail: 'This chat is running somewhere else (another app or window). Wait for it to finish, then send your text as a message.',
    };
  }
  if (/not connected|socket (is )?closed|connection (was )?lost|timed? ?out/i.test(message)) {
    return {
      kind: 'warn',
      title: 'Steer failed',
      detail: 'Hermes could not be reached, so it did not take the steer. Your text is still in the composer.',
    };
  }
  return { kind: 'warn', title: 'Steer failed', detail: 'Hermes did not take the steer. Your text is still in the composer.' };
}

// Fields of an undecided ledger entry that survive a relaunch (hs webStorage); the client, timers and
// promise are rebuilt. `run` keeps only what the history window and the receipt need.
const SAVED_ENTRY_FIELDS = ['id', 'text', 'storedSessionId', 'liveId', 'generation', 'viaAttach', 'anchorRowId', 'sentAt',
  'state', 'stopRequested', 'carried', 'awaitingView', 'uncertainDrop', 'returnedAlready'];

/** JSON-safe copies of the entries worth keeping across a relaunch: undecided ones, and decided ones
 * still waiting for their chat to be opened (their text has not been given back yet). */
export function serializeSteerLedger(entries = []) {
  return (Array.isArray(entries) ? entries : [])
    .filter((entry) => entry && entry.text && entry.storedSessionId
      && (entry.state === STEER_STATES.SENT || (entry.awaitingView === true && steerStateIsFinal(entry.state))))
    .map((entry) => {
      const saved = {};
      for (const key of SAVED_ENTRY_FIELDS) if (entry[key] !== undefined && entry[key] !== null) saved[key] = entry[key];
      const run = entry.run;
      if (run) {
        saved.run = {
          sessionId: run.sessionId || entry.storedSessionId,
          liveId: run.liveId || '',
          submissionId: run.submissionId || '',
          admissionId: run.admissionId || '',
          promptText: run.promptText || '',
          interrupted: run.interrupted === true,
          stopRequested: run.stopRequested === true,
        };
      }
      return saved;
    });
}

/** Entries read back after a relaunch ([] for anything unreadable). Each is marked `restored`; its run
 * (if any) is settled, since this window no longer streams it. */
export function restoreSteerLedger(raw = null) {
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const states = new Set(Object.values(STEER_STATES));
  return list.filter((item) => item && typeof item === 'object' && typeof item.text === 'string' && item.text.trim()
    && typeof item.storedSessionId === 'string' && item.storedSessionId.trim() && states.has(item.state))
    .map((item) => ({
      id: String(item.id || ''),
      text: item.text.trim(),
      storedSessionId: item.storedSessionId.trim(),
      liveId: String(item.liveId || ''),
      client: null,
      generation: null,
      viaAttach: item.viaAttach === true,
      run: item.run && typeof item.run === 'object' ? {
        sessionId: String(item.run.sessionId || item.storedSessionId),
        liveId: String(item.run.liveId || ''),
        submissionId: String(item.run.submissionId || ''),
        admissionId: String(item.run.admissionId || ''),
        promptText: String(item.run.promptText || ''),
        generation: null,
        terminalSeen: false,
        interrupted: item.run.interrupted === true,
        stopRequested: item.run.stopRequested === true,
        settled: true,
      } : null,
      anchorRowId: Number.isInteger(item.anchorRowId) ? item.anchorRowId : null,
      sentAt: Number(item.sentAt) || 0,
      state: item.state,
      stopRequested: item.stopRequested === true,
      carried: item.carried === true,
      uncertainDrop: item.uncertainDrop === true,
      returnedAlready: item.returnedAlready === true,
      restored: true,
      parked: true,
      awaitingView: item.awaitingView === true && item.state !== STEER_STATES.SENT,
      resolving: null,
    }));
}

/** The text shown in the dashed "Steer queued" row: every unresolved steer of one chat, oldest first. */
export function pendingSteerDisplayText(entries = [], sessionId = '') {
  const id = String(sessionId || '').trim();
  if (!id) return '';
  return (Array.isArray(entries) ? entries : [])
    // An entry whose text is already back in the composer (watched for a late use) is not shown as queued.
    .filter((entry) => entry && entry.storedSessionId === id && entry.state === STEER_STATES.SENT && entry.returnedAlready !== true)
    .sort((a, b) => (a.sentAt || 0) - (b.sentAt || 0))
    .map((entry) => String(entry.text || '').trim())
    .filter(Boolean)
    .join('\n\n');
}
