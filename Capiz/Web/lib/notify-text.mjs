// Capiz, Stage 3 (F2 s3-model): what a notification banner may show (EXTRAS §E4.3; DESIGN-3 §9.4, §14).
// Pure, no DOM. Every sender builds its text here; native code (NotifyText.swift, N1) applies the same rules again as a
// backstop. Both are tested against one fixture: tests/stage3/fixtures/notify-text.json.
//
// Rules:
//   1. Titles are Capiz's words plus names, never agent prose: "<agent> replied" (chat title as subtitle),
//      "<agent> needs your OK", "<agent> has a question", "Routine result: <routine>", "Hermes stopped". Names are the
//      agent's shown name (lib/team-model.mjs `shownNameOf`), cleaned like every other text.
//   2. Clean: NFC; every suspicious character removed by `stripInvisibles` (lib/text-safety.mjs: classification by
//      Unicode property: C0/C1 controls and DEL, direction controls, zero-width and other format characters, tag
//      characters, private use, unassigned code points; THREAT-MODEL §7 rule 10: no hand-written character list);
//      U+2028/2029 and other Unicode spaces become spaces; whitespace collapsed.
//   3. Markdown off: fenced code → "(code)", inline backticks dropped, [text](url) → text, images removed, bare URLs →
//      "a link to <host>", heading / emphasis / quote / list markers and HTML tags stripped.
//   4. Secrets → "•••": lib/redaction.mjs (`redactSensitiveText` patterns) plus the compact list both sides share
//      (sk-/sk-ant-, gh*_/github_pat_, xox*-, AKIA, AIza, JWT, Bearer, PEM blocks, password/secret/token/api key
//      assignments, hex ≥ 32, base64 ≥ 40). Redaction runs after invisible characters are removed, so a secret split
//      by zero-width characters is joined first and caught; text hidden in tag characters is dropped entirely.
//   5. Approvals: "<agent> wants to run `<program>`" (program = the command's first word, ≤ 24 of [A-Za-z0-9._-],
//      never arguments, paths or environment); file edits "<agent> wants to change a file"; clarify: the question.
//   6. Caps: title ≤ 64, subtitle ≤ 64, body ≤ 140 grapheme clusters, with "…".
//   7. Preview modes: short (rules 1-6), chat (titles and the chat name only; body "New reply" / "Needs your OK" /
//      "New result"), none (title "Capiz", body "You have an update", no names).
// An approval notice keeps `kind: 'approval'` (native shows it in the strict form; MERGE §2), a clarify 'clarify';
// both gate as 'prompt' (`gateKindOf`).

import { stripInvisibles } from './text-safety.mjs';
import { redactSensitiveText } from './redaction.mjs';
import { clipGraphemes, cleanDisplayName, shownNameOf } from './team-model.mjs';

export const NOTIFY_LIMITS = Object.freeze({ title: 64, subtitle: 64, body: 140, name: 40, question: 140, raw: 20000 });
export const NOTIFY_KINDS = Object.freeze(['reply', 'quickask', 'prompt', 'approval', 'clarify', 'results', 'kanban', 'system']);
export const PREVIEW_MODES = Object.freeze(['short', 'chat', 'none']);
export const MASK = '•••';
const ELLIPSIS = '…';

/** The gate kind (NotifyGate switches and rate limits): approval and clarify are 'prompt'; unknown → 'results'. */
export function gateKindOf(kind) {
  if (kind === 'approval' || kind === 'clarify' || kind === 'prompt') return 'prompt';
  return NOTIFY_KINDS.includes(kind) ? kind : 'results';
}

function bounded(text) {
  const value = typeof text === 'string' ? text : (text == null ? '' : String(text));
  return value.length > NOTIFY_LIMITS.raw ? value.slice(0, NOTIFY_LIMITS.raw) : value;
}

/** Rule 2 without collapsing line breaks (markdown and PEM rules need them): NFC, invisibles out, CR/LF → LF. */
function cleanKeepingLines(text) {
  let value = bounded(text);
  try { value = value.normalize('NFC'); } catch { /* keep */ }
  return stripInvisibles(value.replace(/\r\n?/g, '\n'));
}

/** Rule 2: NFC, invisibles removed, every whitespace run one space, trimmed. */
export function cleanNotifyText(text) {
  return cleanKeepingLines(text).replace(/\s+/g, ' ').trim();
}

function hostOf(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    return /^[A-Za-z0-9.:-]{1,253}$/.test(host) ? host.toLowerCase() : '';
  } catch { return ''; }
}

/** Rule 3: markdown and HTML off (line breaks kept). Inner runs are bounded so hostile text stays linear. */
export function stripMarkdown(text) {
  let value = String(text ?? '');
  value = value.replace(/(^|\n)[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*\2[^\n]*(?=\n|$)|$)/g, '$1(code)');
  value = value.replace(/!\[[^\]\n]{0,500}\]\([^)\n]{0,2000}\)/g, '');
  value = value.replace(/\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, '$1');
  value = value.replace(/\[([^\]\n]{1,500})\]\[[^\]\n]{0,100}\]/g, '$1');
  value = value.replace(/`+([^`\n]{0,2000}?)`+/g, '$1');
  value = value.replace(/`/g, '');
  value = value.replace(/<((?:https?|ftp):\/\/[^>\s]+)>/gi, ' $1 ');
  value = value.replace(/<\/?[A-Za-z][^>\n]{0,500}>/g, '');
  value = value.replace(/\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s<>()[\]{}"'`]+/gi, (url) => {
    const host = hostOf(url.replace(/[.,;:!?]+$/, ''));
    const tail = /[.,;:!?]+$/.exec(url)?.[0] || '';
    return `${host ? `a link to ${host}` : 'a link'}${tail}`;
  });
  value = value.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '');
  value = value.replace(/^[ \t]*>+[ \t]?/gm, '');
  value = value.replace(/^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+/gm, '');
  value = value.replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, '');
  value = value.replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, '$2');
  value = value.replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, '$1$2');
  value = value.replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2');
  return value;
}

const COMPACT_SECRETS = [
  /-----BEGIN [A-Z0-9 ]{1,40}-----[\s\S]*?(?:-----END [A-Z0-9 ]{1,40}-----|$)/g,
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{8,}/g,
  /\bgh[pousr]_[A-Za-z0-9_]{16,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}/g,
  /\bxox[abpr]-[A-Za-z0-9-]{8,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g,
  /\b[0-9a-fA-F]{32,}\b/g,
  /(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{40,}={0,2}/g,
];
const BEARER_RE = /\b(Bearer)(\s+)(?!•••)[A-Za-z0-9._~+/=-]{12,}/gi;
const ASSIGNMENT_RE = /\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth)(["']?\s*[:=]\s*)(["']?)(?!•••)([^\s"',;]{1,512})/gi;

/** Rule 4 → `{ text, count }` (count = places masked). */
export function redactNotifyText(text) {
  let value = String(text ?? '');
  let count = 0;
  value = redactSensitiveText(value).replace(/\[REDACTED_[A-Z_]+\]/g, () => { count += 1; return MASK; });
  value = value.replace(BEARER_RE, (_m, word, space) => { count += 1; return `${word}${space}${MASK}`; });
  value = value.replace(ASSIGNMENT_RE, (_m, key, separator, quote) => { count += 1; return `${key}${separator}${quote}${MASK}`; });
  for (const pattern of COMPACT_SECRETS) {
    value = value.replace(pattern, (match) => {
      if (match === MASK) return match;
      count += 1;
      return MASK;
    });
  }
  value = value.replace(/•••(?:\s*•••)+/g, MASK);
  return { text: value, count };
}

/** Rules 2-4 and a grapheme cap → `{ text, redactions }` (one line). */
export function previewText(text, max = NOTIFY_LIMITS.body) {
  const markdownOff = stripMarkdown(cleanKeepingLines(text));
  const { text: redacted, count } = redactNotifyText(markdownOff);
  const line = redacted.replace(/\s+/g, ' ').trim();
  return { text: clipGraphemes(line, max, ELLIPSIS), redactions: count };
}

/** A name (agent, routine, card, chat) for a title: cleaned, secrets masked, ≤ `max` graphemes. */
export function notifyName(value, max = NOTIFY_LIMITS.name) {
  const raw = value && typeof value === 'object' ? shownNameOf(value) : cleanDisplayName(typeof value === 'string' ? value : '', { max: 4096 });
  return previewText(stripMarkdown(raw), max).text;
}

/**
 * Rule 5: the program an approval runs → its name (≤ 24 of [A-Za-z0-9._-]) or '' (then "a command" is shown).
 * Leading environment assignments (`NAME=value`) are skipped; a path keeps only its last part. Never arguments.
 * The word is read from the raw command (only ASCII spaces split it): a program name holding any hidden or non-ASCII
 * character is not named at all ("cu\u202Erl" must not read as "curl"; the approval card shows it in full).
 */
export function approvalProgram(command) {
  const words = bounded(command).split(/[ \t\r\n]+/).filter(Boolean);
  let index = 0;
  while (index < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index])) index += 1;
  const word = (words[index] || '').replace(/^["']+|["']+$/g, '');
  const program = word.includes('/') ? word.slice(word.lastIndexOf('/') + 1) : word;
  return /^[A-Za-z0-9._-]{1,24}$/.test(program) ? program : '';
}

function finish(kind, title, subtitle, body, redactions) {
  return {
    kind,
    title: clipGraphemes(cleanNotifyText(title), NOTIFY_LIMITS.title, ELLIPSIS),
    subtitle: clipGraphemes(cleanNotifyText(subtitle), NOTIFY_LIMITS.subtitle, ELLIPSIS),
    body: clipGraphemes(cleanNotifyText(body), NOTIFY_LIMITS.body, ELLIPSIS),
    redactions,
  };
}

const CHAT_BODY = Object.freeze({ reply: 'New reply', quickask: 'New reply', approval: 'Needs your OK', clarify: 'Needs your OK', results: 'New result', kanban: 'Card update' });

/**
 * The banner text for one notice → `{ kind, title, subtitle, body, redactions }`. `kind` and `input`:
 *   reply     { agent, chatTitle?, text }        quickask { agent, text }
 *   approval  { agent, command?, edit? }         clarify  { agent, question }
 *   prompt    { agent, request: { kind: 'command'|'edit'|'clarify', command?, question? } } → approval / clarify
 *   results   { routine, text?, failed? }        kanban   { card, status: 'done'|'blocked', detail? }
 *   system    { state: 'stopped'|'back' }
 * `agent` is a name or a roster row (its shown name is used). `preview` ∈ short (default) | chat | none.
 */
export function buildNotification(kind, input = {}, { preview = 'short' } = {}) {
  const value = input && typeof input === 'object' ? input : {};
  const mode = PREVIEW_MODES.includes(preview) ? preview : 'short';
  let type = NOTIFY_KINDS.includes(kind) ? kind : 'results';
  let request = value;
  if (type === 'prompt') {
    request = value.request && typeof value.request === 'object' ? value.request : value;
    type = request.kind === 'clarify' ? 'clarify' : 'approval';
  }
  const agent = notifyName(value.agent) || 'Hermes';
  let title = '';
  let subtitle = '';
  let body = '';
  let redactions = 0;
  const take = (text, max) => { const out = previewText(text, max); redactions += out.redactions; return out.text; };

  if (type === 'reply' || type === 'quickask') {
    title = `${agent} replied`;
    subtitle = type === 'quickask' ? 'Quick ask' : take(value.chatTitle, NOTIFY_LIMITS.subtitle);
    body = take(value.text) || 'Finished replying.';
  } else if (type === 'approval') {
    title = `${agent} needs your OK`;
    if (request.edit === true || request.kind === 'edit') body = `${agent} wants to change a file`;
    else {
      const program = approvalProgram(request.command);
      body = program ? `${agent} wants to run \`${program}\`` : `${agent} wants to run a command`;
    }
  } else if (type === 'clarify') {
    title = `${agent} has a question`;
    body = take(request.question, NOTIFY_LIMITS.question) || 'Waiting for your answer.';
  } else if (type === 'results') {
    const routine = notifyName(value.routine) || 'Routine';
    title = value.failed === true ? `Routine failed: ${routine}` : `Routine result: ${routine}`;
    body = take(value.text) || (value.failed === true ? 'Open Routines to see what happened.' : 'Open the Inbox to read it.');
  } else if (type === 'kanban') {
    const card = notifyName(value.card) || 'A card';
    title = value.status === 'blocked' ? `Card blocked: ${card}` : `Card done: ${card}`;
    body = take(value.detail) || (value.status === 'blocked' ? 'It needs your attention.' : 'Open Kanban to see it.');
  } else if (type === 'system') {
    title = value.state === 'back' ? 'Hermes is back' : 'Hermes stopped';
    body = value.state === 'back' ? 'Chats and routines are running again.' : 'Capiz will reconnect when it’s back.';
  }

  if (mode === 'none') return finish(type, 'Capiz', '', 'You have an update', 0);
  if (mode === 'chat') {
    const chatSubtitle = type === 'reply' ? subtitle : (type === 'quickask' ? 'Quick ask' : '');
    return finish(type, title, chatSubtitle, CHAT_BODY[type] || body, type === 'system' ? 0 : redactions);
  }
  return finish(type, title, subtitle, body, redactions);
}
