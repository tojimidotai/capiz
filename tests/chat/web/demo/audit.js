// Runs inside the demo page (shot.sh … "$(cat audit.js)"; the tests of the views do it for their scenes). Gives back a list of what is wrong:
// a control without a name or without a visible focus, text with too little contrast, something that is cut or outside the window.
const root = document.querySelector('.hs-page[data-page="local-chat"]') ?? document.body;
const areas = () => [root, ...document.querySelectorAll('.hs-k-pop, .hs-lc-pop, .hs-k-sheet, #demoSide:not([hidden])')];
const said = (el) => `${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(' ').filter((name) => name && !name.startsWith('demo-')).join('.')} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)}"`;
const seen = (el) => { const box = el.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('.hs-lc-unseen, .hs-k-title, .hs-k-visually-hidden'); };
const wrong = new Set();

// ---------- contrast ----------
const canvas = document.createElement('canvas');
canvas.width = 1; canvas.height = 1;
const pen = canvas.getContext('2d', { willReadFrequently: true });
const known = new Map();
/** Any CSS colour as [r, g, b, alpha]. */
function colour(text) {
  if (!known.has(text)) { pen.clearRect(0, 0, 1, 1); pen.fillStyle = '#000'; pen.fillStyle = text; pen.fillRect(0, 0, 1, 1); const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data; known.set(text, [r, g, b, a / 255]); }
  return known.get(text);
}
const over = (top, below) => [0, 1, 2].map((i) => top[i] * top[3] + below[i] * (1 - top[3])).concat(1);
const light = (rgb) => { const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** The colours that can be behind an element: one, or one for each stop of the topmost gradient. */
function behind(el) {
  const layers = [];
  for (let node = el; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    const stops = style.backgroundImage.includes('gradient') ? style.backgroundImage.match(/(?:rgba?|color|oklab|color-mix)\([^()]*(?:\([^()]*\)[^()]*)*\)/g) || [] : [];
    if (stops.length) layers.push(stops.map(colour));
    const own = colour(style.backgroundColor);
    if (own[3] > 0) layers.push([own]);
    if (own[3] === 1) break;
  }
  let base = [[...colour(getComputedStyle(document.documentElement).getPropertyValue('--hermes-app-bg') || '#000')]];
  for (const layer of layers.reverse()) base = layer.flatMap((top) => base.map((below) => over(top, below))).slice(0, 24);
  return base;
}
const fade = (el) => { let value = 1; for (let node = el; node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity); return value; };
let checked = 0;
let lowest = 21;
for (const area of areas()) {
  const texts = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const el = texts.currentNode.parentElement;
    if (!texts.currentNode.data.trim() || !seen(el) || el.closest(':disabled, [aria-disabled="true"], [aria-hidden="true"], [inert]')) continue;
    const style = getComputedStyle(el);
    checked += 1;
    const alpha = fade(el);
    const worst = Math.min(...behind(el).map((back) => { const ink = colour(style.color); return ratio(over([ink[0], ink[1], ink[2], ink[3] * alpha], back), back); }));
    const big = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
    if (!big) lowest = Math.min(lowest, worst);
    if (worst < (big ? 3 : 4.495)) wrong.add(`contrast ${worst.toFixed(2)}: ${said(el)}`);
  }
}

// ---------- room ----------
/** What can be moved sideways (long code, a wide table) is there as long as the box around it is. */
function mover(el) {
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) if (up.scrollWidth > up.clientWidth && ['auto', 'scroll'].includes(getComputedStyle(up).overflowX)) return up;
  return el;
}
for (const area of areas()) {
  for (const el of area.querySelectorAll('button, h1, h2, h3, p, b, small, span, label, input, textarea, pre, li, dd, dt')) {
    if (!seen(el) || el.closest('[aria-hidden="true"], [inert]')) continue;
    const box = mover(el).getBoundingClientRect();
    const style = getComputedStyle(el);
    if (box.right > innerWidth + 1 || box.left < -1) wrong.add(`outside the window: ${said(el)}`);
    if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && style.display !== 'inline' && style.overflowX !== 'visible' && style.textOverflow !== 'ellipsis' && !/auto|scroll/.test(style.overflowX)) wrong.add(`cut: ${said(el)}`);
  }
}
if (document.scrollingElement.scrollWidth > innerWidth) wrong.add('the page can be scrolled sideways');
for (const area of areas()) for (const el of [area, ...area.querySelectorAll('div, main, section')]) {
  // What scrolls up and down must not be wider than its column; tables and code scroll sideways on their own.
  if (el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollWidth > el.clientWidth + 1 && !el.closest('.md-table-wrap, pre')) wrong.add(`wider than its column: ${said(el)}`);
}

// ---------- names and focus ----------
// The window of the picture tool is never the active one, so :focus matches nothing in it. Classes take the place of the
// focus: every rule of the page once more, in the same order.
const copy = document.createElement('style');
const rules = (list) => [...list].map((rule) => (rule instanceof CSSImportRule || rule instanceof CSSFontFaceRule ? '' : rule.cssText.replace(/url\([^)]*\)/g, 'none'))).join('\n');
copy.textContent = [...document.styleSheets].map((sheet) => rules(sheet.cssRules)).join('\n').replaceAll(':focus-visible', '.demo-focus').replaceAll(':focus-within', '.demo-within').replace(/:focus(?![-\w])/g, '.demo-focus');
document.head.append(copy);
document.documentElement.classList.add('hs-reduced-motion');
const look = (style) => [style.outlineStyle === 'none' || !parseFloat(style.outlineWidth) ? '' : style.outline, style.boxShadow, parseFloat(style.borderTopWidth) ? style.borderColor : ''].join('|');
const looks = (el) => look(getComputedStyle(el)) + look(getComputedStyle(el, '::after'));
const front = [...document.querySelectorAll('.hs-k-pop')].at(-1);
const controls = [...new Set((front ? [front] : areas()).flatMap((area) => [...area.querySelectorAll('button, input, textarea, select, a[href], a[role="link"], [tabindex="0"], summary')]))].filter((el) => seen(el) && !el.disabled && !el.closest('[inert]'));
for (const el of controls) {
  const name = el.getAttribute('aria-label') || document.getElementById(el.getAttribute('aria-labelledby'))?.textContent || el.labels?.[0]?.textContent || (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ? '' : el.textContent);
  if (!name?.trim()) wrong.add(`no name: ${said(el)}`);
  // A ring can be on the control itself or on what stands around it (the composer, a choice).
  const around = [el, ...(el.parentElement ? el.parentElement.children : []), el.closest('label'), el.closest('[data-hs-drop]')].filter(Boolean);
  const from = around.map(looks);
  const up = [];
  for (let node = el; node; node = node.parentElement) { node.classList.add('demo-within'); up.push(node); }
  el.classList.add('demo-focus');
  if (!around.some((node, i) => looks(node) !== from[i])) wrong.add(`focus can't be seen: ${said(el)}`);
  el.classList.remove('demo-focus');
  for (const node of up) node.classList.remove('demo-within');
}
copy.remove();
document.documentElement.classList.remove('hs-reduced-motion');

return JSON.stringify({ controls: controls.length, texts: checked, lowest: Number(lowest.toFixed(2)), errors: demo.page?.debugState().errors ?? [], wrong: [...wrong] });
