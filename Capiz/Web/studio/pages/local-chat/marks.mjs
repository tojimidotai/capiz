// Capiz › Chat: the marks that the model writes behind a statement (CHAT-PLAN.md 7.6): [d1 p7] is file 1, page 7; [d2] a file without
// pages; [w3] source 3; [w3 i1] a picture of source 3. Pure: which marks a text has, which of them are real, and their words. A mark counts only
// if the page or the source was in the request of this very answer. Capiz can say that much and no more: it does not check that the statement is
// right.

// The same letters as `ChatMark` in ChatTypes.swift; marks.test.mjs compares them.
export const ONE = '(d([0-9]{1,3})(?: ?p\\.? ?([0-9]{1,5}))?|w([0-9]{1,3})(?: ?i ?([0-9]))?)';
export const GROUP = `\\[${ONE}(?: ?[,;] ?${ONE})*\\]`;

/** The brackets of a text: [{ start, end, marks: [{ kind: 'page', n, page } | { kind: 'source', n, picture }] }]. `page` or `picture` null: none was named. */
export function findMarks(text) {
  if (!text.includes('[')) return [];
  return [...text.matchAll(new RegExp(GROUP, 'g'))].map((bracket) => ({
    start: bracket.index,
    end: bracket.index + bracket[0].length,
    marks: [...bracket[0].matchAll(new RegExp(ONE, 'g'))].map((m) => (m[4] ? { kind: 'source', n: Number(m[4]), picture: m[5] ? Number(m[5]) : null } : { kind: 'page', n: Number(m[2]), page: m[3] ? Number(m[3]) : null })),
  }));
}

/** A bracket at the end of a growing text that may still become a mark, or the head of a call-out ("[!TIP]"). It is not shown until that is clear. */
const UNFINISHED = /\[(?:[dw][0-9 dipw.,;]{0,60}|![A-Za-z]{0,12})?$/;
export const settledEnd = (text) => { const at = text.search(UNFINISHED); return at < 0 ? text.length : at; };

/**
 * What a mark stands for, or null if it is not real. `answer`: its `given` pages and `sources`. `sources`, `files`: all of the chat.
 * → { kind: 'page', key, n, page, file, name, pages } (page 0: the file has none), for a picture of the person with `picture: true`,
 * or { kind: 'source', key, n, source }, for "[w3 i1]" with `picture`, its entry in `source.pictures`
 */
export function judgeMark(mark, answer, sources = [], files = []) {
  if (mark.kind === 'source') {
    const source = answer.sources?.includes(mark.n) ? sources.find((entry) => entry.n === mark.n) : null;
    const named = Number.isInteger(mark.picture);
    const picture = named ? source?.pictures?.find((entry) => entry.k === mark.picture) : null;
    // A picture that the source does not have was invented.
    if (!source || (named && !picture)) return null;
    return { kind: 'source', key: `w${mark.n}`, n: mark.n, source, ...(picture && { picture }) };
  }
  const given = answer.given?.find((entry) => entry.n === mark.n);
  if (!given) {
    // `given` names only files with words to read, so a picture that the person added to the chat is looked up among the files.
    const file = mark.page === null ? files.find((entry) => entry.n === mark.n && entry.kind === 'picture') : null;
    return file ? { kind: 'page', key: `d${mark.n}`, n: mark.n, page: 0, file: file.id, name: file.name, pages: 0, picture: true } : null;
  }
  const { file, name, pages } = given;
  // A page of a file that has none, or a file with pages but no page: nobody could look it up.
  if (pages ? mark.page === null || mark.page < given.from || mark.page > given.to : mark.page !== null) return null;
  return { kind: 'page', key: pages ? `d${mark.n}p${mark.page}` : `d${mark.n}`, n: mark.n, page: mark.page ?? 0, file, name, pages };
}

/** "Studio lease 2027.pdf" → "Studio lease 2027"; long names lose their middle, because the end often tells them apart. */
export function shortName(name, size = 28) {
  const letters = Array.from(name.replace(/(.)\.[A-Za-z0-9]{1,8}$/, '$1'));
  if (letters.length <= size) return letters.join('');
  const half = Math.floor((size - 1) / 2);
  return `${letters.slice(0, size - 1 - half).join('').trimEnd()}…${letters.slice(-half).join('').trimStart()}`;
}

/** The words on the button. `single`: the chat has only one file to read, so its name is not needed. null (not real) has fixed words. */
export function markWords(real, t, { single = false } = {}) {
  if (!real) return t('markNone');
  if (real.kind === 'source') return real.source.site;
  if (!real.page) return shortName(real.name);
  return single ? t('markPage', { page: real.page }) : t('markFilePage', { name: shortName(real.name), page: real.page });
}

/** Whether the chat has only one file with text. Pictures have no pages, so they do not count. */
export const isSingle = (files) => files.filter((file) => file.kind !== 'picture').length <= 1;

/** All real marks of an answer, each once, in the order of the text. Marks inside code are only letters. */
export function usedMarks(answer, sources = [], files = []) {
  const text = answer.text.replace(/^ *(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ *\1[`~]* *$|(?![\s\S]))/gm, ' ').replace(/(`+)[^`][\s\S]*?\1/g, ' ');
  const found = new Map();
  for (const mark of findMarks(text).flatMap((bracket) => bracket.marks)) {
    const { picture, ...real } = judgeMark(mark, answer, sources, files) ?? {};
    if (real.key && !found.has(real.key)) found.set(real.key, real);
  }
  return [...found.values()];
}

/** The end of a sentence: a mark with a blank behind it, not the point of "p. 3" or "Mr. ". */
const ENDS = /(?<!\b(?:p|pp|no|nr|vs|cf|ca|Mr|Mrs|Ms|Dr|St|e\.g|i\.e|z\.B|bzw|Abs|Art))[.!?…。！？]["'”’)\]]*(?:\s+|(?<=[。！？]))/gu;
/**
 * The sentence in front of a mark, for `near`: Capiz looks for the passage of the page that is closest to it. `before`: the text of the
 * paragraph up to the mark. A very short sentence ("Yes.") says too little, so the one before it comes along.
 */
export function sentenceBefore(before, { least = 24, most = 1000 } = {}) {
  const text = before.replace(/\s+/g, ' ').trim();
  const starts = [0, ...[...text.matchAll(ENDS)].map((end) => end.index + end[0].length)].filter((at) => at < text.length);
  let from = starts.pop() ?? 0;
  while (starts.length && text.length - from < least) from = starts.pop();
  return text.slice(from).slice(-most).toWellFormed();
}
