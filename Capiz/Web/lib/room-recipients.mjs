// Capiz, Stage 3 (F2 s3-model): who a room message goes to, read from the text (DESIGN-3 §7.6). Pure, no DOM.
//
// The text stays the one source of truth: Hermes routes a room turn by the @handles in it, and the composer's To token
// only reads them. Handles follow lib/room-mentions.mjs (the same pattern the room's mention highlighting uses: a
// handle not preceded by a word character, dot, @ or dash, and not followed by more handle characters), and the
// routing rule follows lib/bot-group-runtime.mjs `groupMembersForTurn`: no mention, @everyone (or @all), or no mention
// that names a member → everyone; otherwise the named members, in roster order.
// Picking a recipient in the To menu inserts or removes "@handle " at the start of the text (`toggleRecipient`).

import { buildMentionPattern, mentionHandles } from './room-mentions.mjs';
import { cleanDisplayName, profileIdOf } from './team-model.mjs';

const HANDLE_RE = /^[a-z0-9_-]+$/i;
const EVERYONE = new Set(['everyone', 'all']);

function memberList(members = []) {
  const out = [];
  const seen = new Set();
  for (const member of Array.isArray(members) ? members : []) {
    const name = profileIdOf(member);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const title = cleanDisplayName(typeof member === 'object' ? (member.title ?? member.displayName ?? member.display_name ?? '') : '');
    const handle = typeof member === 'object' && typeof member.handle === 'string' && HANDLE_RE.test(member.handle) ? member.handle : '';
    out.push({ name, title, handle });
  }
  return out;
}

/** The handle "@…" Capiz inserts for a member: its room handle (hosted rooms seat one), else its title when that is
 *  already a valid handle (the router matches titles as they are), else its id. */
export function handleFor(member) {
  const [entry] = memberList([member]);
  if (!entry) return '';
  if (entry.handle) return entry.handle;
  if (HANDLE_RE.test(entry.title) && !EVERYONE.has(entry.title.toLowerCase())) return entry.title;
  return entry.name;
}

function handleTable(members) {
  const list = memberList(members);
  const table = mentionHandles(list);
  // Room handles (hosted rooms seat members under a handle) answer too.
  for (const member of list) {
    if (member.handle && !table.some((entry) => entry.handle.toLowerCase() === member.handle.toLowerCase())) table.push({ handle: member.handle, owner: member.name });
  }
  if (!table.some((entry) => entry.handle.toLowerCase() === 'all')) table.push({ handle: 'all', owner: '' });
  return { list, table };
}

/** Every mention in the text that names a member or everyone → `[{ handle, owner, index }]` (owner '' = everyone). */
export function findMentions(text = '', members = []) {
  const value = String(text ?? '');
  if (!value.includes('@')) return [];
  const { table } = handleTable(members);
  const pattern = buildMentionPattern(table);
  if (!pattern) return [];
  const byKey = new Map(table.map((entry) => [entry.handle.toLowerCase(), entry]));
  const out = [];
  for (const match of value.matchAll(pattern)) {
    const entry = byKey.get(match[2].toLowerCase());
    if (entry) out.push({ handle: match[2], owner: entry.owner, index: match.index + match[1].length });
  }
  return out;
}

/**
 * Who the text addresses → `{ kind: 'everyone'|'some', profiles: [id], handles: [handle] }`. Everyone when the text
 * names nobody, names @everyone / @all, or names no member of this room; otherwise the members it names, in roster
 * order.
 */
export function roomRecipients(text = '', members = []) {
  const { list } = handleTable(members);
  const mentions = findMentions(text, members);
  if (!mentions.length || mentions.some((mention) => !mention.owner)) return { kind: 'everyone', profiles: list.map((member) => member.name), handles: [] };
  const named = new Set(mentions.map((mention) => mention.owner));
  const profiles = list.filter((member) => named.has(member.name)).map((member) => member.name);
  if (!profiles.length) return { kind: 'everyone', profiles: list.map((member) => member.name), handles: [] };
  const handles = [];
  for (const mention of mentions) if (!handles.some((handle) => handle.toLowerCase() === mention.handle.toLowerCase())) handles.push(mention.handle);
  return { kind: 'some', profiles, handles };
}

/** The shown names for the To token ("To Juniper, Atlas"): `[{ profile, name }]` for 'some', [] for everyone. */
export function recipientNames(recipients, members = []) {
  if (!recipients || recipients.kind !== 'some') return [];
  const list = memberList(members);
  return recipients.profiles.map((profile) => {
    const member = list.find((entry) => entry.name === profile);
    return { profile, name: member?.title || profile };
  });
}

// The run of "@handle" tokens (and the spaces between them) at the very start of the text (leading spaces allowed).
function leadingRun(text, members) {
  const value = String(text ?? '');
  const tokens = [];
  let end = /^[ \t]*/.exec(value)[0].length;
  for (const mention of findMentions(value, members)) {
    if (mention.index !== end) break;
    tokens.push(mention);
    end = mention.index + 1 + mention.handle.length;
    end += /^[ \t]*/.exec(value.slice(end))[0].length;
  }
  return { tokens, end };
}

/**
 * Insert or remove "@handle " for `member` at the start of the text (the To menu). A member already named in the
 * leading run is removed from it; otherwise its handle is added at the end of the run (an @everyone / @all there is
 * dropped, since a named agent is no longer everyone). → `{ value, delta }` (`delta` = how far the text after the run
 * moved, for the caret).
 */
export function toggleRecipient(text = '', member, members = []) {
  const value = String(text ?? '');
  const handle = handleFor(member);
  if (!handle) return { value, delta: 0 };
  const owner = profileIdOf(member);
  const { tokens, end } = leadingRun(value, members);
  const present = tokens.some((token) => token.owner === owner);
  const next = present
    ? tokens.filter((token) => token.owner !== owner)
    : [...tokens.filter((token) => token.owner !== ''), { handle, owner }];
  const head = next.map((token) => `@${token.handle} `).join('');
  const result = `${head}${value.slice(end)}`;
  return { value: result, delta: result.length - value.length };
}

/** "Everyone": remove the leading run of @handles (mentions later in the text are prose and stay). → `{ value, delta }`. */
export function setEveryone(text = '', members = []) {
  const value = String(text ?? '');
  const { end } = leadingRun(value, members);
  const next = value.slice(end);
  return { value: next, delta: next.length - value.length };
}
