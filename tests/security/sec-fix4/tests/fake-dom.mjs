// sec-fix4: a small DOM for the approval-card tests, with just enough layout (scroll sizes, client rects, computed
// style, clipping ancestors) and a canvas whose "ink" the test decides. Not a test file itself (no .test.mjs suffix).

export class El {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.parentElement = null;
    this.attrs = {};
    this.dataset = {};
    this.listeners = {};
    this.className = '';
    this._text = '';
    this.disabled = false;
    this.hidden = false;
    this.title = '';
    this.open = false;
    this.tabIndex = -1;
    this.scrollTop = 0;
    this.style = {};
  }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  append(...nodes) {
    for (const n of nodes) {
      const list = n?.isFragment ? n.children : [n];
      for (const c of list) { if (c instanceof El) c.parentElement = this; this.children.push(c); }
    }
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  dispatch(type) { for (const fn of [...(this.listeners[type] || [])]) fn({ type, preventDefault() {}, stopPropagation() {} }); }
  click() { this.dispatch('click'); }
  focus() {}
  matches(sel) {
    if (sel.startsWith('.')) return this.className.split(/\s+/).includes(sel.slice(1));
    let m = /^\[data-([a-z-]+)="([^"]*)"\]$/.exec(sel);
    if (m) return this.dataset[m[1]] === m[2];
    m = /^\[data-([a-z-]+)\]$/.exec(sel);
    if (m) return Object.hasOwn(this.dataset, m[1]);
    return this.tagName === sel.toUpperCase();
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.children) { if (c instanceof El) { if (c.matches(sel)) out.push(c); walk(c); } } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  // ---- layout (only the command box and clipping ancestors are modelled) ----
  get isCommand() { const c = this.className.split(/\s+/); return c.includes('agent-prompt-command') || c.includes('agent-prompt-diff'); }
  get scrollHeight() { return this.ownerDocument.layout.scrollHeight(this); }
  get clientHeight() { return this.ownerDocument.layout.clientHeight(this); }
  get clientWidth() { return this.ownerDocument.layout.width; }
  get scrollWidth() { return this.ownerDocument.layout.scrollWidth?.(this) ?? this.ownerDocument.layout.width; }
  get clientTop() { return 0; }
  getBoundingClientRect() {
    const box = this.ownerDocument.layout.rect(this);
    return { top: box.top, bottom: box.top + box.height, left: 0, right: this.ownerDocument.layout.width, width: this.ownerDocument.layout.width, height: box.height };
  }
}

/**
 * makeDoc({ inkless, layout }):
 *   inkless: Set of characters the fake canvas draws without ink.
 *   layout: { width, innerHeight, top, lineHeight, charsPerLine, clip: { el?, top, height } } (defaults below).
 * The command box's scroll height comes from its text (wrapped at charsPerLine); its client height from its class
 * (collapsed 90 px, expanded 300 px, otherwise up to 150 px); a hidden container gives 0.
 */
export function makeDoc({ inkless = new Set(), layout = {}, withCanvas = true, withStyle = true } = {}) {
  const doc = { activeElement: null, visibilityState: 'visible', listeners: {} };
  doc.addEventListener = (type, fn) => { (doc.listeners[type] ||= []).push(fn); };
  doc.removeEventListener = (type, fn) => { doc.listeners[type] = (doc.listeners[type] || []).filter((f) => f !== fn); };
  doc.drawn = [];
  doc.createElement = (tag) => {
    const el = new El(tag, doc);
    if (tag === 'canvas' && withCanvas) {
      el.width = 0; el.height = 0;
      el.getContext = () => {
        const cells = new Map();
        const ctx = {
          canvas: el, font: '', fillStyle: '', textBaseline: '',
          clearRect() { cells.clear(); }, save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
          fillText(char, x, y) {
            doc.drawn.push({ char, font: ctx.font });
            const col = Math.round((x - 16) / 48); const row = Math.round((y - 32) / 48);
            if (!inkless.has(char)) cells.set(`${col},${row}`, true);
          },
          getImageData(x0, y0, w, h) {
            const data = new Uint8ClampedArray(w * h * 4);
            for (const key of cells.keys()) {
              const [col, row] = key.split(',').map(Number);
              const px = col * 48 + 20; const py = row * 48 + 25;
              data[(py * w + px) * 4 + 3] = 255;
            }
            return { data };
          },
        };
        return ctx;
      };
    }
    return el;
  };
  doc.createDocumentFragment = () => { const f = new El('#fragment', doc); f.isFragment = true; return f; };
  doc.documentElement = new El('html', doc);
  const L = { width: 400, innerHeight: 816, top: 400, lineHeight: 15, charsPerLine: 60, ...layout };
  const hiddenUp = (el) => { for (let n = el; n; n = n.parentElement) if (n.hidden) return true; return false; };
  L.scrollHeight = (el) => {
    if (!el.isCommand) return 0;
    const text = el.className.includes('agent-prompt-diff') ? el.children.map((row) => row.textContent).join('\n') : el.textContent;
    const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(Array.from(line).length / L.charsPerLine)), 0);
    return lines * L.lineHeight + 14;
  };
  L.clientHeight = (el) => {
    if (L.clip && el === L.clip.el) return L.clip.height;
    if (!el.isCommand || hiddenUp(el)) return 0;
    const cls = el.className;
    const max = cls.includes('agent-prompt-diff') ? 200 : cls.includes('is-collapsed') ? 90 : cls.includes('is-expanded') ? 300 : 150;
    return Math.min(L.scrollHeight(el), max);
  };
  L.rect = (el) => {
    if (L.clip && el === L.clip.el) return { top: L.clip.top, height: L.clip.height };
    if (el.isCommand) return { top: hiddenUp(el) ? 0 : L.top, height: L.clientHeight(el) };
    return { top: 0, height: L.innerHeight };
  };
  doc.layout = L;
  const view = { innerHeight: L.innerHeight, listeners: {} };
  view.addEventListener = (type, fn) => { (view.listeners[type] ||= []).push(fn); };
  view.removeEventListener = (type, fn) => { view.listeners[type] = (view.listeners[type] || []).filter((f) => f !== fn); };
  if (withStyle) {
    view.getComputedStyle = (el) => ({
      fontFamily: 'JetBrains Mono, monospace',
      display: el.hidden ? 'none' : 'block',
      visibility: 'visible',
      opacity: '1',
      overflowX: L.clip && el === L.clip.el ? 'hidden' : 'visible',
      overflowY: L.clip && el === L.clip.el ? 'hidden' : 'visible',
    });
  }
  doc.defaultView = view;
  return doc;
}

export const t = (key, params = {}) => `${key}${Object.keys(params).length ? ' ' + JSON.stringify(params) : ''}`;

export async function loadCard() {
  const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
  const { createPromptCard } = await import(`${WEB}/lib/prompt-card.mjs`);
  const { PROMPT_KINDS } = await import(`${WEB}/lib/gateway-prompts.mjs`);
  return { createPromptCard, PROMPT_KINDS };
}

/** Mounts one approval card; returns { doc, container, card, answers, rerender }. */
export async function mountCard(entry, docOptions = {}, { wrap = false } = {}) {
  const { createPromptCard, PROMPT_KINDS } = await loadCard();
  const doc = makeDoc(docOptions);
  const root = doc.createElement('div');
  const container = doc.createElement('section');
  container.className = 'agent-prompt-card';
  root.append(container);
  doc.documentElement.append(root);
  if (wrap && docOptions.layout?.clip) docOptions.layout.clip.el = root;
  if (wrap && doc.layout.clip) doc.layout.clip.el = root;
  const answers = [];
  const controller = { subscribe() { return () => {}; }, answerApproval(key, choice) { answers.push(choice); }, answerClarify() {}, dismiss() {} };
  const full = { kind: PROMPT_KINDS.approval, status: 'pending', actionable: true, choices: ['once', 'session', 'always', 'deny'], description: '', ...entry };
  const card = createPromptCard({ container, t, controller, now: () => 0, native: true });
  card.render({ visible: [full], now: 0 });
  return { doc, container, card, answers, entry: full, rerender: (patch = {}) => card.render({ visible: [{ ...full, ...patch }], now: 0 }) };
}

export const choicesOf = (c) => c.querySelectorAll('BUTTON').filter((b) => b.dataset.choice).map((b) => b.dataset.choice + (b.disabled ? '(off)' : ''));
export const chipsOf = (node) => node.querySelectorAll('.agent-prompt-chip').map((n) => n.textContent);
