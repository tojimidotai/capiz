// Which payloads Capiz takes, for the stand-in in mock-bridge.mjs. The truth is `ChatRule` and `ChatField` in ChatTypes.swift; engine.test.mjs
// compares this table with the examples of tests/chat/contract (commands.json: all taken, refused.json: none).
const fits = (pattern) => (v) => typeof v === 'string' && pattern.test(v);
const word = (...words) => (v) => words.includes(v);
const int = (from, to) => (v) => Number.isInteger(v) && v >= from && v <= to;
const bool = (v) => typeof v === 'boolean';
const id = fits(/^[a-z0-9-]{1,64}$/);
const text = (from, to) => (v) => typeof v === 'string' && v.length >= from && v.length <= to && v.isWellFormed() && !v.includes('\0');
const seen = (v) => /[^\s\p{Cc}\p{Cf}\p{DI}\p{Co}\u2800]/u.test(v);
const line = (to) => (v) => text(1, to)(v) && !/[\p{Cc}\u2028\u2029]/u.test(v) && seen(v);
const level = word('off', 'auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max');
const key = fits(/^[!-~]{1,512}$/);
const language = fits(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/);
const bytes = (base64) => base64.length / 4 * 3 - (/=*$/.exec(base64)[0].length);
const picture = (v) => fits(/^[A-Za-z0-9+/]+={0,2}$/)(v) && v.length % 4 === 0 && bytes(v) <= 20 << 20;
const keys = (v, ...known) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((key) => known.includes(key));
const range = (v) => (v.from === undefined || int(1, 99999)(v.from)) && (v.to === undefined || int(1, 99999)(v.to)) && (v.from ?? 1) <= (v.to ?? 99999);
const files = (v) => Array.isArray(v) && v.length <= 10 && v.every((file) => keys(file, 'id', 'from', 'to') && id(file.id) && range(file)) && new Set(v.map((file) => file.id)).size === v.length;
const pasted = (v) => Array.isArray(v) && v.length <= 20 && v.every(text(1, 200000));
const span = (v) => Array.isArray(v) && v.length === 2 && int(0, 200000)(v[0]) && int(1, 200000)(v[1]) && v[0] + v[1] <= 200000;
/** Only an address that says exactly what opens: the way `new URL(…).href` writes it, http and https without a user name, or mailto. */
const link = (v) => {
  if (!fits(/^[!-~]{1,2048}$/)(v)) return false;
  let url;
  try { url = new URL(v); } catch { return false; }
  if (url.href !== v && url.href !== `${v}/`) return false;
  return ['http:', 'https:'].includes(url.protocol) ? !v.slice(0, v.indexOf('/', 8) + 1 || undefined).includes('@') : url.protocol === 'mailto:' && v.length > 7;
};
const style = (v) => text(0, 200)(v) && !/[\p{Cc}\u2028\u2029;{}\\]/u.test(v) && (v === '' || Boolean(v.trim())) && !/url\(|src\(|image\(|image-set\(|\/\*|<!--/i.test(v.replace(/[^\0-\x7f]/g, ''));
const vars = (v) => keys(v, ...Object.keys(v ?? {})) && Object.keys(v).length <= 120 && Object.entries(v).every(([name, value]) => /^--[a-z0-9-]{1,60}$/.test(name) && style(value));
const parts = (v) => Array.isArray(v) && v.length >= 1 && v.length <= 2000 && v.every((part) => text(1, 200000)(part) && seen(part)) && v.reduce((sum, part) => sum + part.length, 0) <= 200000;
const some = (body) => Object.keys(body).length > 0;

const C = { chat: id };
/** command: [{ key: rule, 'key?': a key that may be missing }, a rule for the whole payload, what differs in a small window] */
const RULES = {
  hello: [{}],
  open: [{ chat: (v) => v === null || id(v), 'message?': id }, (body) => body.chat !== null || !('message' in body)],
  new: [{ 'web?': bool, 'temporary?': word(true) }],
  set: [{ ...C, 'title?': line(120), 'pinned?': bool, 'model?': line(300), 'thinking?': level, 'web?': bool, 'temporary?': word(false), 'draft?': text(0, 200000) }, (body) => Object.keys(body).length > 1, ['chat', 'web', 'draft']],
  delete: [C],
  send: [{ ...C, text: text(0, 200000), 'files?': files, 'replace?': id, 'pasted?': pasted, 'mine?': pasted }, (body) => (seen(body.text) || Boolean(body.files?.length)) && [body.pasted, body.mine].every((pieces) => (pieces ?? []).join('').length <= body.text.length)],
  again: [{ ...C, message: id, how: word('same', 'shorter', 'simpler', 'more', 'less'), 'own?': word(true) }], more: [{ ...C, message: id }], stop: [C], enough: [C],
  find: [{ text: text(1, 200), 'limit?': int(1, 100) }, (body) => seen(body.text)],
  copy: [{ 'chat?': id, 'message?': id, 'text?': text(1, 1 << 20) }, (body) => ('text' in body ? Object.keys(body).length === 1 && new TextEncoder().encode(body.text).length <= 1 << 20 : 'chat' in body && 'message' in body)],
  save: [{ ...C, 'message?': id }], link: [{ ...C, url: link }],
  'file.pick': [C], 'file.paste': [{ ...C, mime: word('image/png', 'image/jpeg', 'image/gif', 'image/webp'), base64: picture }],
  'file.remove': [{ ...C, file: id }], 'file.scan': [{ ...C, file: id }], 'file.page': [{ ...C, file: id, 'page?': int(1, 99999), 'near?': text(0, 1000) }],
  'file.picture': [{ ...C, file: id, 'page?': int(1, 99999), 'passage?': span, 'small?': bool }, (body) => !('page' in body ? 'small' in body : 'passage' in body), ['chat', 'file', 'small']],
  'file.use': [{ ...C, file: id, use: bool }], 'file.open': [{ ...C, file: id }],
  'web.page': [{ ...C, n: int(1, 999), 'near?': text(0, 1000) }], 'web.picture': [{ ...C, n: int(1, 999), k: int(1, 3) }],
  'prefs.set': [{ 'model?': line(300), 'thinking?': level, 'textSize?': word(14, 15, 17, 19, 22), 'language?': (v) => v === '' || language(v), 'voice?': fits(/^[!-~]{0,200}$/), 'rate?': (v) => typeof v === 'number' && v >= 0 && v <= 1, 'searchFirst?': word('tavily', 'firecrawl') }, some],
  'omlx.find': [{}], 'omlx.load': [{ model: line(300) }], 'omlx.open': [{}], 'key.set': [{ key }], 'search.key': [{ service: word('tavily', 'firecrawl'), key: (v) => v === null || key(v) }],
  'voice.listen': [C], 'voice.stop': [{}], 'voice.load': [{ language }], 'voice.read': [{ ...C, message: id, parts, language }], 'voice.quiet': [{}],
  'window.open': [C], 'window.set': [{ front: bool }], 'window.main': [{}],
  look: [{ theme: fits(/^[A-Za-z0-9:_-]{1,64}$/), mode: word('light', 'dark'), effective: word('light', 'dark'), vars }],
};
const MAIN = ['new', 'delete', 'find', 'save', 'file.scan', 'file.use', 'file.open', 'prefs.set', 'omlx.load', 'omlx.open', 'key.set', 'search.key', 'voice.load', 'window.open', 'look'];

/** Whether Capiz would take this payload. `window`: the chat of the small window that asks, '' for the main page. */
export function accepts(command, payload, { window = '' } = {}) {
  const name = String(command).replace(/^chat\./, '');
  if (!String(command).startsWith('chat.') || !Object.hasOwn(RULES, name) || payload === null || typeof payload !== 'object' || Array.isArray(payload) || 'op' in payload) return false;
  if (window ? MAIN.includes(name) : ['window.set', 'window.main'].includes(name)) return false;
  const [shape, also, here] = RULES[name];
  let body = payload;
  if (window) {
    if (Object.values(body).includes(null) || ('chat' in body && body.chat !== window) || (here && Object.keys(body).some((key) => !here.includes(key)))) return false;
    if (('chat' in shape || 'chat?' in shape) && !(name === 'copy' && 'text' in body)) body = { ...body, chat: window };
  }
  const known = Object.keys(shape).map((key) => key.replace('?', ''));
  return Object.keys(body).every((key) => known.includes(key))
    && Object.entries(shape).every(([key, rule]) => (key.endsWith('?') && !(key.slice(0, -1) in body)) || (key.replace('?', '') in body && rule(body[key.replace('?', '')])))
    && (!also || Boolean(also(body)));
}
