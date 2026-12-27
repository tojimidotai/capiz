// Security round 7 (sec-fix7, rck6-1, defence in depth): which answers an approval may get, beyond what the card shows.
//
// Hermes 1.0.7 rewrites every approval command before Capiz sees it (secret redaction), and a rewrite can change what
// the command does without leaving any mark. Hermes still offers "This chat" (session) and
// "Always" for such a request, and an "Always" given to a request the person misread lets every later command of that
// danger class run without asking again. So Capiz offers neither for a request Hermes marks as risky unless the person
// turned that on: Settings › Hermes on this Mac › Network protection › "Offer “Always” for commands Hermes marks as
// risky" (off by default; turning it on needs a native confirmation and is stored natively as `hs.native.*`, which page
// storage calls can't write; the page learns it through `security.status`). Hermes marks a request risky when it carries
// a danger class (`riskFlagged`, gateway-prompts.mjs: a pattern key, or the description it fills with the class); with
// Hermes 1.0.7 that is every command it asks about.
//
// `textOnceOnly` / `rejectOnly` repeat the card's text rules (the command, the description, what can't be shown) so the
// controller can refuse a broader answer than the card offers even if something else asked for it. They are a subset of
// the card's rules (the card adds what it measures while drawing), so the controller never refuses what the card offers.

import { describeCommand, revealSegments } from './text-safety.mjs';

let offerAlwaysRisky = false;
const listeners = new Set();

/** The current policy (`offerAlwaysRisky`: false until native code says the person allowed it). */
export function approvalPolicy() {
  return { offerAlwaysRisky };
}

/** Sets the policy from native code's answer (`security.status` / `approvals.policy.set`); only `true` turns it on. */
export function setApprovalPolicy(policy = {}) {
  const next = policy?.offerAlwaysRisky === true;
  if (next === offerAlwaysRisky) return;
  offerAlwaysRisky = next;
  for (const listener of [...listeners]) {
    try {
      listener(approvalPolicy());
    } catch {
      // A listener's failure must not stop the others.
    }
  }
}

/** Calls `listener(policy)` whenever the policy changes; returns an unsubscribe function. */
export function onApprovalPolicyChange(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True when the risky-request rule takes "This chat" and "Always" away from this approval (an edit is once only
 *  anyway). */
export function riskyNarrowsChoices(entry, policy = approvalPolicy()) {
  return Boolean(entry) && entry.kind === 'approval' && !entry.edit && entry.riskFlagged === true
    && policy?.offerAlwaysRisky !== true;
}

/** The card's text rules for "Approve once" at most: the command's (`describeCommand(...).onceOnly`) and the
 *  description's (any character outside printable ASCII, hidden character, Hermes marker or site). */
export function textOnceOnly(entry) {
  if (!entry || entry.kind !== 'approval') return false;
  if (entry.edit) return true;
  if (describeCommand(entry.command || '').onceOnly) return true;
  const reason = revealSegments(entry.description || '', { strict: true, hermes: true });
  return reason.nonAscii > 0 || reason.count > 0 || reason.redactions > 0 || reason.escapes > 0 || reason.sites > 0;
}

/** The card's "show it all or reject it" rule, as far as it follows from the request itself (the card also measures the
 *  diff it draws). */
export function rejectOnly(entry) {
  if (!entry || entry.kind !== 'approval') return false;
  if (entry.commandTruncated || entry.descriptionTruncated) return true;
  return Boolean(entry.edit && (entry.edit.truncated || entry.edit.pathsCut));
}

/** True when `choice` may be sent for this approval: Reject always; nothing else for a request that can only be
 *  rejected; "This chat" / "Always" only when neither the text rules nor the risky-request rule allow just one run. */
export function choiceAllowed(entry, choice, policy = approvalPolicy()) {
  // Read the choice the way the reply builders do (trimmed, lower case), so a differently spelled "ALWAYS " is judged as
  // the "always" it would be sent as.
  const picked = typeof choice === 'string' ? choice.trim().toLowerCase() : '';
  if (picked === 'deny') return true;
  if (rejectOnly(entry)) return false;
  if (picked === 'once') return true;
  if (picked === 'session' || picked === 'always') return !textOnceOnly(entry) && !riskyNarrowsChoices(entry, policy);
  return false;
}
