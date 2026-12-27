// Turns a model id into a short readable name with a quieter tag beside it:
// "anthropic/claude-sonnet-4-6[1m]" reads { name: 'Sonnet 4.6', tag: '1M' }.
import { IS_CAPIZ } from './studio-native.mjs';

// Names whose usual spelling a plain capital letter would get wrong.
const SPELLINGS = new Map(
  ['AI', 'BGE', 'DeepSeek', 'ERNIE', 'FP8', 'GLM', 'GPT', 'IT', 'MiMo', 'MiniMax', 'OpenAI', 'VL']
    .map((spelling) => [spelling.toLowerCase(), spelling]),
);

// Applied once each, in this order, to the end of the id. The order matters: a
// date hides behind a variant word or a context size, never the other way round,
// so "model-fast-20260101" keeps "Fast" in its name. Every repeat has an upper
// limit, because ids are untrusted text and may be very long.
const SUFFIXES = [
  {
    // Quantisation of a local model: only the part before the first "_" is worth
    // showing. An instruct or chat marker (with its build number) says nothing
    // new on such a file, so it goes too.
    pattern: /(?:-(?:instruct|chat)(?:-\d{4})?)?-(?:UD-)?(I?Q\d{1,2}|B?F16|F32)(?:_[A-Z\d]{1,3}){0,3}$/i,
    label: (text) => text.toUpperCase(),
  },
  {
    pattern: /-(fast|flash|thinking|preview|latest)$/i,
    label: (text) => capitalise(text.toLowerCase()),
  },
  {
    // Context size, such as "[1m]" or "[400k]".
    pattern: /\[(\d{1,6}[km])\]$/i,
    label: (text) => text.toUpperCase(),
  },
  {
    // Date pin, 20260131 or 2026-01-31: dropped without a tag.
    pattern: /-20\d\d(-?)(?:0[1-9]|1[0-2])\1(?:0[1-9]|[12]\d|3[01])$/,
  },
];

function capitalise(word) {
  return word.replace(/^./u, (letter) => letter.toUpperCase());
}

function formatWord(word, keepCase) {
  const known = SPELLINGS.get(word.toLowerCase());
  if (known) return known;
  // Parameter counts: 30B, and A3B for the active part of a mixture of experts.
  if (/^a?\d+b$/i.test(word)) return word.toUpperCase();
  // OpenAI writes o1, o3 and so on with a small letter.
  if (keepCase || /^o\d+$/.test(word)) return word;
  return capitalise(word);
}

export function friendlyModelParts(id, { native = IS_CAPIZ } = {}) {
  // Anything but text or a number cannot be a model id, and String() may throw on it.
  const full = typeof id === 'string' || typeof id === 'number' ? String(id).trim() : '';
  if (!full) return { name: 'No model', tag: '' };

  let rest = full.slice(full.lastIndexOf('/') + 1);
  const scope = native ? rest.lastIndexOf('::') : -1;
  if (scope >= 0) rest = rest.slice(scope + 2);

  const tags = [];
  for (const { pattern, label } of SUFFIXES) {
    const match = pattern.exec(rest);
    if (!match) continue;
    rest = rest.slice(0, match.index);
    if (label) tags.push(label(match[1]));
  }

  // Claude ids write the dot of a version as a dash. Others do not, and there
  // "4-70b" is a version next to a size.
  if (/^claude-/i.test(rest)) {
    rest = rest.slice('claude-'.length).replace(/\b(\d{1,2})-(\d{1,2})\b/, '$1.$2');
  }

  // Looked at only now, so capitals in the provider or in a suffix do not count.
  const keepCase = native && /\p{Lu}/u.test(rest);
  const name = rest
    .replaceAll('-', ' ')
    .trim()
    .replace(/[\p{L}\p{M}\p{N}_]+/gu, (word) => formatWord(word, keepCase));

  // Nothing left, as with "claude-" or "provider/": the id itself says more.
  return name ? { name, tag: tags.join(' ') } : { name: full, tag: '' };
}

export function friendlyModelName(id, options) {
  const { name, tag } = friendlyModelParts(id, options);
  return tag ? `${name} ${tag}` : name;
}
