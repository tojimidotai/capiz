// Capiz › Code: small pure helpers of the sheet "Abilities" and of the search (no DOM, no bridge, no texts).

export const PARTS = Object.freeze(['skills', 'servers', 'rules', 'project', 'running', 'memory', 'settings']);
/** As in CodeTypes.swift (CodeLimit). */
export const LIMITS = Object.freeze({ rules: 20_000, target: 1024, args: 50, arg: 1024, helpers: 8, findFrom: 2, findTo: 200 });
export const ROOMS = Object.freeze([32_768, 65_536, 131_072, 262_144]);

/** Names that Capiz takes for skills and connected tools: they end up in settings files. */
export const goodName = (text) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(String(text ?? ''));

/** The project that the sheet begins with: the open one, the picked one, the one used last. Its id, or null. */
export function projectOf({ open, ui, prefs, projects }) {
  const known = (id) => projects.some((project) => project.id === id);
  const newest = [...projects].sort((a, b) => b.updated - a.updated)[0]?.id ?? null;
  return [open?.session?.project, ui?.project, prefs?.lastProject].find(known) ?? newest;
}

/**
 * A typed command as { target, args }, or null when a quote is not closed or there is nothing. No shell ever reads it: only spaces
 * part it, single and double quotes hold a part together, every other sign stays as it is.
 */
export function commandOf(text) {
  const words = [];
  let word = null;
  let quote = '';
  for (const sign of String(text ?? '')) {
    if (quote) { if (sign === quote) quote = ''; else word += sign; }
    else if (sign === '"' || sign === "'") { quote = sign; word ??= ''; }
    else if (/\s/.test(sign)) { if (word !== null) words.push(word); word = null; }
    else word = (word ?? '') + sign;
  }
  if (quote) return null;
  if (word !== null) words.push(word);
  const [target, ...args] = words;
  return target ? { target, args } : null;
}
export const commandFits = ({ target, args }) => target.length <= LIMITS.target && args.length <= LIMITS.args && args.every((arg) => arg.length <= LIMITS.arg);
/** What Capiz starts (CodeAbilities.swift): a program by its name or its full path. Not one from the project's folder, and no shell, which would run whatever stands behind it. */
export const isProgram = (target) => /^(~?\/.|[A-Za-z0-9][A-Za-z0-9._+-]*$)/.test(target) && !/(^|\/)((ba|z|da|k|c|tc|fi)?sh|env)$/i.test(target);
/** The way back: how a connected tool is reached, as one line to read. */
export const lineOf = ({ target, args = [] }) => [target, ...args].map((word) => (word && !/[\s"']/.test(word) ? word : word.includes('"') ? `'${word}'` : `"${word}"`)).join(' ');

/** A typed web address, or null. `open`: it is not encrypted and does not stay on this Mac. */
export function addressOf(text) {
  const target = String(text ?? '').trim();
  if (!/^https?:\/\/[!-[\]-~]+$/i.test(target) || target.length > LIMITS.target || !URL.canParse(target)) return null;
  const { protocol, hostname, username, password } = new URL(target);
  if (username || password) return null;
  return { target, open: protocol === 'http:' && !/^(localhost|127(\.\d+){3}|\[::1\])$/.test(hostname) };
}

/** Text in pieces, the found words marked: [{ text, hit }]. The whole search text if it is there, else its single words. */
export function piecesOf(text, wanted) {
  const plain = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const whole = plain(String(wanted ?? '').trim());
  if (!whole) return [{ text, hit: false }];
  const words = [...new Set(String(wanted).trim().split(/\s+/).filter((word) => word.length > 1))].map(plain);
  const find = new RegExp(`(${new RegExp(whole, 'iu').test(text) || !words.length ? whole : words.join('|')})`, 'giu');
  return text.split(find).map((piece, i) => ({ text: piece, hit: i % 2 === 1 })).filter((piece) => piece.text);
}

/** The places by conversation, the last used first: [{ session, hits }]. A conversation whose name fits is there without places too. */
export function groupHits(sessions, hits, wanted) {
  const words = wanted.trim().toLowerCase();
  const of = Map.groupBy(hits, (hit) => hit.session);
  return sessions.map((session) => ({ session, hits: of.get(session.id) ?? [] }))
    .filter(({ session, hits: here }) => here.length || session.name.toLowerCase().includes(words))
    .sort((a, b) => b.session.updated - a.session.updated);
}
