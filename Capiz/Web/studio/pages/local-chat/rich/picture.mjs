// Capiz › Chat: a picture in an answer or in a question, and the large view over the page for pictures and figures.
//
// A picture comes from Capiz as a data: or blob: address (`load`) and never from an address in a text. What stands below it (`caption`) can be
// a stranger's text, so it is only ever put in as letters.
import { svg } from './draw.mjs';

export const STRINGS = {
  pictureEnlarge: 'Enlarge',
  pictureEnlargeName: 'Enlarge: {name}',
  pictureName: 'Picture',
  pictureGone: 'Picture not shown',
  pictureClose: 'Close',
  pictureLarger: 'Larger',
  pictureSmaller: 'Smaller',
  pictureFit: 'Fit to the window',
};

export function make(tag, className = '', text = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  if (tag === 'button') el.type = 'button';
  return el;
}
/** Line icons in the way of studio/icons.mjs. */
const GLYPHS = {
  enlarge: 'M9.5 2.75h3.75V6.5M13.25 2.75 9 7M6.5 13.25H2.75V9.5M2.75 13.25 7 9', close: 'm4 4 8 8M12 4l-8 8', plus: 'M8 3v10M3 8h10', minus: 'M3 8h10',
  code: 'M5 4.25 1.5 8 5 11.75M11 4.25 14.5 8 11 11.75M9.35 2.75l-2.7 10.5', done: 'm3.5 8.5 3 3 6-7',
  copy: 'M6.75 5.25h5.5a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5h-5.5a1.5 1.5 0 0 1-1.5-1.5v-5.5a1.5 1.5 0 0 1 1.5-1.5zM10.75 5.25v-1.5a1.5 1.5 0 0 0-1.5-1.5h-5.5a1.5 1.5 0 0 0-1.5 1.5v5.5a1.5 1.5 0 0 0 1.5 1.5h1.5',
};
export const icon = (name) => svg('svg', { viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d: GLYPHS[name] }));
/** A quiet button with an icon; `words`: shown beside it, else only on pointing. */
export function tool(name, says, press, { words = false } = {}) {
  const el = make('button', `hs-lc-fig-tool${words ? '' : ' is-icon'}`);
  el.append(icon(name), ...(words ? [make('span', '', says)] : []));
  if (!words) { el.title = says; el.setAttribute('aria-label', says); }
  el.addEventListener('click', press);
  return el;
}

const STEP = 1.25;
const EDGE = { side: 22, top: 44, head: 44, inside: 24 };                          // px, as in figure.css
/** How much smaller or larger something has to be to be seen whole in the large view. */
export const fitted = (w, h) => Math.min((innerWidth - 2 * (EDGE.side + EDGE.inside)) / w, (innerHeight - EDGE.top - EDGE.side - EDGE.head - 2 * EDGE.inside) / h);
/**
 * Shows `el` large over the page: buttons, pinching, + − 0, Esc closes. `w`, `h`: its size in px. It is shown whole at first, but not larger than
 * `most` (2: twice its size) and not smaller than `least`: then it begins at its top left. `from`: gets the focus back. Gives back `close`.
 */
export function enlarge({ t }, { el, name, w, h, most = 2, least = 0, from = null }) {
  const box = make('dialog', 'hs-lc-pop hs-ui hs-lc-big');
  const room = make('div', 'hs-lc-big-room');
  const inner = make('div', 'hs-lc-big-in');
  const percent = make('button', 'hs-lc-fig-tool hs-lc-big-percent');
  let zoom = 0;                          // 0: nobody has chosen one, so it fits
  let size = 1;
  const fitting = () => Math.min(most, Math.max(0.05, Math.min((room.offsetWidth - 2 * EDGE.inside) / w, (room.offsetHeight - 2 * EDGE.inside) / h)));
  /** `at`: the place on the screen that stays where it is. */
  function draw(at = null) {
    const area = room.getBoundingClientRect();
    const [x, y] = at ? [at.clientX - area.left, at.clientY - area.top] : [area.width / 2, area.height / 2];
    const before = el.getBoundingClientRect();
    const [partX, partY] = before.width ? [(area.left + x - before.left) / before.width, (area.top + y - before.top) / before.height] : [0.5, 0.5];
    size = zoom || fitting();
    inner.style.width = `${w * size}px`;
    inner.style.height = `${h * size}px`;
    const after = el.getBoundingClientRect();
    room.scrollLeft += after.left + partX * after.width - (area.left + x);
    room.scrollTop += after.top + partY * after.height - (area.top + y);
    percent.textContent = new Intl.NumberFormat(document.documentElement.lang || 'en', { style: 'percent' }).format(size);
  }
  const zoomTo = (value, at) => { zoom = Math.min(8, Math.max(Math.min(0.25, fitting()), value)); draw(at); };

  const head = make('div', 'hs-lc-big-head');
  const title = make('h2', 'hs-lc-big-name', name);
  title.dir = 'auto';
  percent.title = t('pictureFit');
  percent.addEventListener('click', () => { zoom = 0; draw(); });
  head.append(title, tool('minus', t('pictureSmaller'), () => zoomTo(size / STEP)), percent, tool('plus', t('pictureLarger'), () => zoomTo(size * STEP)), tool('close', t('pictureClose'), close));
  box.setAttribute('aria-label', name);
  room.tabIndex = 0;
  inner.append(el);
  room.append(inner);
  box.append(head, room);

  // Pinching on a trackpad. WebKit gives it as gestures of its own.
  let began = 1;
  for (const [kind, act] of [['gesturestart', () => { began = size; }], ['gesturechange', (event) => zoomTo(began * event.scale, event)], ['gestureend', () => {}]]) box.addEventListener(kind, (event) => { event.preventDefault(); act(event); });
  box.addEventListener('wheel', (event) => { if (!event.ctrlKey && !event.metaKey) return; event.preventDefault(); zoomTo(size * Math.exp(-event.deltaY / 200), event); }, { passive: false });
  box.addEventListener('keydown', (event) => {
    event.stopPropagation();                                                     // the page below has keys of its own
    if (event.key === 'Tab') {                                                   // round and round in here
      const [first, last] = event.shiftKey ? [room, head.querySelector('button')] : [head.querySelector('button'), room];
      if (document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); } else if (event.key === '+' || event.key === '=') zoomTo(size * STEP);
    else if (event.key === '-') zoomTo(size / STEP); else if (event.key === '0') { zoom = 0; draw(); }
  });
  box.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  box.addEventListener('click', (event) => { if (event.target === box) close(); });
  const sizes = new ResizeObserver(() => requestAnimationFrame(() => { if (open && !zoom) draw(); }));
  let open = true;
  function close() {
    if (!open) return;
    open = false;
    sizes.disconnect();
    box.close();
    box.remove();
    if (from?.isConnected) from.focus({ preventScroll: true });
  }
  document.body.append(box);
  box.showModal();
  room.focus({ preventScroll: true });
  if (fitting() < least) zoom = least;
  draw();
  [room.scrollLeft, room.scrollTop] = [0, 0];
  sizes.observe(room);
  return close;
}

const SAFE = /^(?:data:image\/(?:png|jpeg|gif|webp);base64,|blob:)/;
/**
 * A picture with its place: as high as it will be before it is there. `load(mark)` gives its address; `caption` is a text (can be ""), `site` an
 * element that stands behind it, or null. If the picture does not come, only the words stay.
 */
export function createPicture({ t, load }, { mark, caption = '', site = null }) {
  const el = make('figure', 'hs-lc-pic is-coming');
  const open = make('button', 'hs-lc-pic-open');
  const img = make('img');
  const words = make('figcaption', 'hs-lc-pic-words');
  const name = caption || t('pictureName');
  const size = (w, h) => { el.style.setProperty('--w', String(w)); el.style.setProperty('--h', String(h)); };
  const { w, h } = mark.picture ?? {};
  if (w > 0 && h > 0) size(w, h);
  img.alt = name;
  img.draggable = false;
  open.disabled = true;
  open.append(img);
  if (caption) { const text = make('span', '', caption); text.dir = 'auto'; words.append(text); }
  if (site) words.append(site);
  el.append(open, ...(caption || site ? [words] : []));
  open.setAttribute('aria-label', t('pictureEnlargeName', { name }));
  open.title = t('pictureEnlarge');
  open.addEventListener('click', () => {
    const large = make('img');
    large.src = img.src;
    large.alt = name;
    large.draggable = false;
    enlarge({ t }, { el: large, name, w: img.naturalWidth, h: img.naturalHeight, most: 1, from: open });
  });
  (async () => {
    const address = await load(mark);
    if (!SAFE.test(address)) throw new Error('no picture');
    img.src = address;
    await img.decode();
    size(img.naturalWidth, img.naturalHeight);
    open.disabled = false;
    el.classList.remove('is-coming');
  })().catch(() => {
    open.remove();
    el.classList.replace('is-coming', 'is-gone');
    if (!caption && !site) el.append(make('figcaption', 'hs-lc-pic-words', t('pictureGone')));
  });
  return { el };
}
