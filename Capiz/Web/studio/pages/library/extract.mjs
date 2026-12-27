// Capiz › Library: the extractor (pure; no DOM, no network). DESIGN §6.11, BUILD-PLAN §7 P-library,
// memory-graph-inbox-library §4.3-4.4.
//
// Hermes 1.0.7 has no Library backend, so Capiz reads each chat's stored transcript and picks out what Hermes made:
//   - assistant rows: Markdown images and links, MEDIA: lines, bare http(s) links and absolute / home file paths with a
//     known extension (the kinds and extensions of Web/lib/artifact-actions.mjs; the path scan below also finds a path
//     followed by a whole sentence, and paths with spaces in them);
//   - tool rows: JSON results under keys that name an output (saved_to, output_path, generated, screenshot, …), and
//     for tools that make things (not tools that only read or run something) the file paths in their text.
// User rows are left out (what the person sent is not something Hermes made), and so are compaction summaries.
// One chat yields at most 400 items; the same thing named twice in one chat is one item (its first mention).
//
// Stored item (compact, kept in the Library index): { k: 'image'|'file'|'link', v: value, l: label, t: ms,
//   ri?: 1 (a remote image, shown as a link: Capiz never fetches remote images), tn?: tool name }.

import { describeArtifactFile, isLocalArtifactPath } from '../../../lib/artifact-actions.mjs';

export const MAX_ITEMS_PER_CHAT = 400;

export const IMAGE_EXTENSIONS = Object.freeze(new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'tif', 'tiff', 'ico', 'heic', 'heif']));

// Tools whose output is what they read, ran or looked up (command output, file contents, search hits, page text).
// A path or link in that output was not made by Hermes, so their text is not scanned; structured output keys still
// count.
export const READER_TOOLS = Object.freeze(new Set([
  'terminal', 'execute_code', 'read_file', 'search_files', 'list_files', 'list_directory', 'process', 'patch',
  'web_search', 'web_extract', 'browser_snapshot', 'browser_navigate', 'browser_click', 'browser_type', 'browser_scroll',
  'browser_back', 'browser_press', 'browser_get_images', 'browser_vision', 'session_search', 'skill_view', 'skills_list',
  'memory', 'todo', 'clarify', 'vision_analyze', 'delegate_task', 'mixture_of_agents', 'cronjob',
]));

// Tool names that make something: their plain `path` / `url` / `file` result keys count as outputs too.
const MAKER_TOOL_RE = /(create|export|render|save|write|generat|tts|speech|image|screenshot|draw|plot|chart|download|record|convert|compose|capture|make)/i;

// Result keys that name an output (snake, camel or kebab case; compared after folding to snake case).
const OUTPUT_KEY_RE = /^(saved(_to|_as|_at|_path|_file)?|output(_path|_paths|_file|_files|_url|_dir_file)?|outputs|out_path|out_file|generated(_path|_file|_files|_url|_image|_images)?|artifacts?|artifact_(path|paths|url|file)|attachments?|attachment_(path|url)|download(_path|_url|ed_to)?|downloads|screenshots?|screenshot_(path|file|url)|images?|image_(path|paths|file|url|urls)|audio(_path|_file|_url)?|video(_path|_file|_url)?|media(_path|_url)?|result_(path|file)|export(ed)?(_path|_file|_to)?|written_to|dest(ination)?(_path)?|file_(path|url)|files)$/;
const MAKER_KEY_RE = /^(path|paths|url|urls|file|location)$/;

const SENSITIVE_NAME_RE = /^(\.env(\..*)?|\.envrc|auth\.json|auth\.lock|credentials(\.json)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|.+\.pem|.+\.key|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|vault\.json\.enc)$/i;
const SENSITIVE_DIR_RE = /(^|\/)(\.ssh|\.aws|\.gnupg|\.config\/gh|mcp-tokens)(\/|$)/i;

const TRAILING_PUNCT_RE = /[.,;:!?\]}>"'`*_~]+$/;
// A Markdown target: <anything>, a local path that may contain spaces (models often write those unescaped), or a plain
// URL (balanced parentheses allowed), each with an optional "title".
const MD_TARGET = String.raw`\(\s*(?:<([^>\n]+)>|((?:~\/|\/|file:\/\/)[^)\n]*?(?:\([^)\n]*\)[^)\n]*?)*)|([^)\s]+(?:\([^)\s]*\)[^)\s]*)*))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)`;
const MARKDOWN_IMAGE_RE = new RegExp(String.raw`!\[([^\]\n]{0,300})\]` + MD_TARGET, 'g');
const MARKDOWN_LINK_RE = new RegExp(String.raw`(?<![!\\])\[([^\]\n]{1,300})\]` + MD_TARGET, 'g');
const BARE_URL_RE = /\bhttps?:\/\/[^\s<>"'`\]\[{}|\\^]+/gi;
const MEDIA_LINE_RE = /(?:^|\n)[ \t]*MEDIA:[ \t]*([^\n]+)/g;
const PATH_ROOT_RE = /~[\\/]|\/|[A-Za-z]:[\\/]/g;
const PATH_TRAILING_RE = /[.,;:!?)\]}>"'`*]+$/;
const ROOT_BLOCKERS_RE = /[A-Za-z0-9_\/:.\-~@%\\]/;
const WORD_STARTS_PATH_RE = /^[(\["'`<]*(?:~[\\/]|\/|[A-Za-z]:[\\/])/;
const MAX_PATH_WORDS = 12;

/** Milliseconds from epoch seconds or milliseconds (0 when missing). */
export function toMs(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1e11 ? Math.round(n * 1000) : Math.round(n);
}

function stripWrapping(value) {
  let text = String(value ?? '').trim();
  while (text.length >= 2 && ((text[0] === '<' && text.at(-1) === '>') || (['"', "'", '`'].includes(text[0]) && text.at(-1) === text[0]))) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

function hasControlChars(text) {
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) < 32) return true;
  return false;
}

/** A local path as Hermes would resolve it ('' when it is not one): file:// URLs decoded, wrapping and punctuation dropped. */
export function normalizeLocalPath(raw) {
  let path = stripWrapping(raw).replace(/^MEDIA:\s*/i, '');
  if (/^file:\/\//i.test(path)) {
    path = path.slice(7);
    if (/^localhost\//i.test(path)) path = path.slice(9);
    try { path = decodeURIComponent(path); } catch { /* keep as written */ }
  }
  path = path.replace(TRAILING_PUNCT_RE, '');
  if (!path || hasControlChars(path) || !isLocalArtifactPath(path)) return '';
  return path;
}

/** An http(s) link in a comparable form ('' when it is not one). Unbalanced closing brackets at the end are dropped. */
export function normalizeUrl(raw) {
  let text = stripWrapping(raw).replace(TRAILING_PUNCT_RE, '');
  while (text.endsWith(')') && (text.match(/\(/g) || []).length < (text.match(/\)/g) || []).length) {
    text = text.slice(0, -1).replace(TRAILING_PUNCT_RE, '');
  }
  if (!/^https?:\/\//i.test(text) || hasControlChars(text)) return '';
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (!url.hostname) return '';
    if (url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

/** The host of a link without "www." ('' when unreadable). */
export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./i, ''); } catch { return ''; }
}

function sensitive(path) {
  const name = String(path).split(/[\\/]/).pop() || '';
  return SENSITIVE_NAME_RE.test(name) || SENSITIVE_DIR_RE.test(String(path).replace(/\\/g, '/'));
}

/** What a local path is: { kind: 'image'|'file', ext, fileKind, badge, label } or null (no known extension, sensitive). */
export function classifyPath(path) {
  const value = normalizeLocalPath(path);
  if (!value || sensitive(value)) return null;
  const described = describeArtifactFile(value);
  if (!described.extension || !hasKnownExtension(described)) return null;
  return {
    kind: IMAGE_EXTENSIONS.has(described.extension) ? 'image' : 'file',
    ext: described.extension,
    fileKind: described.kind,
    badge: described.badge,
    label: described.name,
  };
}

function hasKnownExtension(described) {
  // describeArtifactFile maps unknown extensions to 'binary'; only a mapped extension (or a real binary type) counts.
  return described.kind !== 'binary' || ['exe', 'msi', 'dll', 'bin', 'iso', 'dmg'].includes(described.extension);
}

function pathItem(raw, label, source) {
  const value = normalizeLocalPath(raw);
  if (!value) return null;
  const info = classifyPath(value);
  if (!info) return null;
  const cleanLabel = String(label || '').trim();
  return { k: info.kind, v: value, l: cleanLabel && cleanLabel !== value ? cleanLabel.slice(0, 200) : info.label, src: source };
}

function linkItem(raw, label, { image = false, source = 'text' } = {}) {
  const value = normalizeUrl(raw);
  if (!value) return null;
  const item = { k: 'link', v: value, l: String(label || '').trim().slice(0, 200) || '', src: source };
  if (image) item.ri = 1;
  return item;
}

/** One target written in Markdown or a MEDIA: line: a local path, a file:// URL or an http(s) link. */
function targetItem(target, label, { image = false, source = 'markdown' } = {}) {
  const text = stripWrapping(target);
  if (!text || /^(data|blob|javascript|mailto):/i.test(text)) return null;
  if (/^https?:\/\//i.test(text)) return linkItem(text, label, { image, source });
  return pathItem(text, label, source);
}

/**
 * Items named in free text (an assistant reply, or a maker tool's text when allowUrls is false).
 * Returns [{ k, v, l, src, ri? }] in reading order, not yet de-duplicated.
 */
export function extractFromText(text, { allowUrls = true, limit = MAX_ITEMS_PER_CHAT } = {}) {
  const raw = String(text ?? '');
  if (!raw.trim()) return [];
  const out = [];
  const push = (item) => { if (item && out.length < limit) out.push(item); };
  // Markdown images and links first; their spans are blanked so the later passes do not see them again.
  let rest = raw.replace(MARKDOWN_IMAGE_RE, (whole, alt, angle, local, plain) => {
    push(targetItem(angle || local || plain, alt, { image: true, source: 'markdown' }));
    return ' '.repeat(whole.length);
  });
  rest = rest.replace(MARKDOWN_LINK_RE, (whole, label, angle, local, plain) => {
    const item = targetItem(angle || local || plain, label, { source: 'markdown' });
    if (item && (allowUrls || item.k !== 'link')) push(item);
    return ' '.repeat(whole.length);
  });
  rest = rest.replace(MEDIA_LINE_RE, (whole, target) => {
    push(targetItem(target, '', { source: 'media' }));
    return whole.startsWith('\n') ? `\n${' '.repeat(whole.length - 1)}` : ' '.repeat(whole.length);
  });
  if (allowUrls) {
    rest = rest.replace(BARE_URL_RE, (whole) => {
      push(linkItem(whole, '', { source: 'text' }));
      return ' '.repeat(whole.length);
    });
  }
  for (const found of scanPaths(rest, limit)) push(pathItem(found, '', 'text'));
  return out;
}

function endsWithKnownExtension(text) {
  const match = /\.([A-Za-z0-9]{1,12})$/.exec(text);
  if (!match) return false;
  const described = describeArtifactFile(text);
  return Boolean(described.extension) && hasKnownExtension(described);
}

/**
 * Absolute and home paths with a known extension in free text, in order. A path may contain spaces ("…/Hermes
 * chat/…/a.png"): from each path root the scan adds one word at a time (at most 12) and stops at the first prefix
 * that ends in a known extension, so prose after the path ("… q3.csv so you can sort them.") is never part of it.
 * A root right after a letter, digit, slash, colon or dot (URLs, "and/or", "1/2") does not start a path.
 */
export function scanPaths(text, limit = MAX_ITEMS_PER_CHAT) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    let index = 0;
    while (index < line.length && out.length < limit) {
      PATH_ROOT_RE.lastIndex = index;
      const match = PATH_ROOT_RE.exec(line);
      if (!match) break;
      const start = match.index;
      const previous = start > 0 ? line[start - 1] : '';
      if (previous && ROOT_BLOCKERS_RE.test(previous)) { index = start + match[0].length; continue; }
      const parts = line.slice(start).split(/([ \t]+)/);
      let joined = '';
      let found = '';
      for (let p = 0, words = 0; p < parts.length && words < MAX_PATH_WORDS; p += 2, words += 1) {
        const word = parts[p];
        if (words > 0 && WORD_STARTS_PATH_RE.test(word)) break;
        joined = words === 0 ? word : `${joined}${parts[p - 1]}${word}`;
        let candidate = joined.replace(PATH_TRAILING_RE, '');
        if (candidate.endsWith(')')) candidate = candidate.slice(0, -1);
        if (endsWithKnownExtension(candidate)) { found = candidate; break; }
      }
      if (found) {
        out.push(found);
        index = start + found.length;
      } else {
        index = start + match[0].length;
      }
    }
  }
  return out;
}

function foldKey(key) {
  return String(key || '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[-\s]+/g, '_').toLowerCase();
}

function looksLikeJson(text) {
  const trimmed = String(text || '').trim();
  return (trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'));
}

function collectStrings(value, depth, sink) {
  if (depth > 4 || sink.length > 200) return;
  if (typeof value === 'string') { sink.push(value); return; }
  if (Array.isArray(value)) { for (const entry of value.slice(0, 200)) collectStrings(entry, depth + 1, sink); return; }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      const folded = foldKey(key);
      if (typeof entry === 'string' && !MAKER_KEY_RE.test(folded) && !OUTPUT_KEY_RE.test(folded)) continue;
      collectStrings(entry, depth + 1, sink);
    }
  }
}

function walkJson(value, { maker, depth = 0, out, limit }) {
  if (depth > 5 || out.length >= limit || !value || typeof value !== 'object') return;
  const entries = Array.isArray(value) ? value.map((entry) => [null, entry]) : Object.entries(value);
  for (const [key, entry] of entries) {
    if (out.length >= limit) return;
    const folded = key === null ? '' : foldKey(key);
    const isOutput = folded && (OUTPUT_KEY_RE.test(folded) || (maker && depth === 0 && MAKER_KEY_RE.test(folded)));
    if (isOutput) {
      const strings = [];
      collectStrings(entry, 0, strings);
      for (const text of strings) {
        const item = targetItem(text, '', { image: /image|screenshot|photo|picture/.test(folded), source: 'tool' });
        if (item && out.length < limit) out.push(item);
      }
    } else if (entry && typeof entry === 'object') {
      walkJson(entry, { maker, depth: depth + 1, out, limit });
    }
  }
}

/** Items in one tool result. content: the row's text (JSON or plain); toolName: the tool that answered. */
export function extractFromToolResult(content, toolName = '', { limit = MAX_ITEMS_PER_CHAT } = {}) {
  const name = String(toolName || '').trim();
  const reader = READER_TOOLS.has(name);
  const maker = !reader && MAKER_TOOL_RE.test(name);
  const out = [];
  let parsed;
  if (typeof content === 'object' && content !== null) parsed = content;
  else if (looksLikeJson(content)) {
    try { parsed = JSON.parse(String(content)); } catch { parsed = undefined; }
  }
  if (parsed !== undefined) {
    walkJson(parsed, { maker, out, limit });
    return out;
  }
  if (reader) return out;
  return extractFromText(String(content ?? ''), { allowUrls: false, limit }).map((item) => ({ ...item, src: 'tool' }));
}

/** The text of a stored row: a string content, the text parts of a content list, or `text`. */
export function rowText(row) {
  const content = row?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object' && typeof part.text === 'string') return part.text;
      return '';
    }).filter(Boolean).join('\n');
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') return content.text;
  return typeof row?.text === 'string' ? row.text : '';
}

// Image parts of a content list (when a transcript was read with images inline): a file:// or https URL is an item;
// an inline data: image has no path, so it is not.
function imageParts(row) {
  const content = row?.content;
  if (!Array.isArray(content)) return [];
  const out = [];
  for (const part of content) {
    if (!part || typeof part !== 'object' || !['image_url', 'input_image', 'image'].includes(part.type)) continue;
    const url = typeof part.image_url === 'object' ? part.image_url?.url : part.image_url;
    if (typeof url === 'string' && !/^data:/i.test(url)) {
      const item = targetItem(url, '', { image: true, source: 'tool' });
      if (item) out.push(item);
    }
  }
  return out;
}

function skippedRow(row) {
  const kind = String(row?.display_kind || '');
  return kind === 'compaction' || kind === 'hidden' || row?._compressed_summary === true;
}

/**
 * Everything one chat yields. rows: its stored rows, oldest first (any number of pages concatenated).
 * Returns { items: [{ k, v, l, t, ri?, tn? }], partial } with at most `maxItems` items, de-duplicated by kind+value
 * (first mention wins; a later Markdown label replaces a bare file name).
 */
export function extractChat(rows, { maxItems = MAX_ITEMS_PER_CHAT } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const toolNames = new Map();
  for (const row of list) {
    if (row?.role !== 'assistant' || !Array.isArray(row.tool_calls)) continue;
    for (const call of row.tool_calls) {
      const id = call?.id;
      const name = call?.function?.name || call?.name;
      if (id && name) toolNames.set(String(id), String(name));
    }
  }
  const byKey = new Map();
  const items = [];
  let partial = false;
  for (const row of list) {
    if (!row || (row.role !== 'assistant' && row.role !== 'tool') || skippedRow(row)) continue;
    const at = toMs(row.timestamp);
    let found;
    let tool = '';
    if (row.role === 'assistant') {
      found = [...extractFromText(rowText(row), { allowUrls: true }), ...imageParts(row)];
    } else {
      tool = String(row.tool_name || row.name || toolNames.get(String(row.tool_call_id || '')) || '');
      const content = typeof row.content === 'string' || (row.content && typeof row.content === 'object' && !Array.isArray(row.content)) ? row.content : rowText(row);
      found = [...extractFromToolResult(content, tool), ...imageParts(row)];
    }
    for (const item of found) {
      const key = `${item.k}\u0000${item.v}`;
      const existing = byKey.get(key);
      if (existing) {
        if (item.src === 'markdown' && item.l && existing.l === defaultLabel(existing)) existing.l = item.l;
        continue;
      }
      if (items.length >= maxItems) { partial = true; continue; }
      const stored = { k: item.k, v: item.v, l: item.l || '', t: at };
      if (item.ri) stored.ri = 1;
      if (tool) stored.tn = tool.slice(0, 80);
      byKey.set(key, stored);
      items.push(stored);
    }
  }
  return { items, partial };
}

function defaultLabel(item) {
  if (item.k === 'link') return '';
  return describeArtifactFile(item.v).name;
}
