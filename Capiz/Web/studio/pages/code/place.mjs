// Capiz › Code: where the preview is. The page of the project is drawn by a second web view that lies on top of this one
// (CODE-PLAN.md 6.5), so Capiz reports the rectangle of an empty element, and takes the preview away as soon as anything of
// this page lies over it: a menu, a question sheet, a toast, the app's own dialogs. One of these for the whole page.

const LOOK_AGAIN_MS = 600;

/** set(element | null): the element whose rectangle the preview fills. show() / hide(): the page's own. */
export function createPlace({ place, root }) {
  let target = null;
  let shown = false;
  let frame = 0;
  let timer = 0;
  let sent = '';
  let moving = false;

  const resize = new ResizeObserver(() => soon());
  // Menus, sheets and toasts are added to the end of <body> or into the sheet and toast layers.
  const added = new MutationObserver(() => soon());

  function soon() {
    if (!shown || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; report(); });
  }

  /** Something lies over the element: the topmost element at one of these points has nothing to do with it. Also close to the edges,
   *  but not on them: the divider beside the panel reaches three pixels in, so that it is easy to catch. */
  function covered(rect) {
    const along = (from, size) => [from + 5, from + size * 0.25, from + size * 0.5, from + size * 0.75, from + size - 5];
    for (const x of along(rect.left, rect.width)) {
      for (const y of along(rect.top, rect.height)) {
        const top = document.elementFromPoint(x, y);
        if (top && !target.contains(top) && !top.contains(target)) return true;
      }
    }
    return false;
  }

  function report() {
    const rect = target?.isConnected && shown ? target.getBoundingClientRect() : null;
    const visible = Boolean(rect && !moving && rect.width > 40 && rect.height > 40 && !covered(rect));
    const next = visible
      ? { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height), radius: parseFloat(getComputedStyle(target).borderBottomLeftRadius) || 0, visible: true }
      : { x: 0, y: 0, w: 0, h: 0, radius: 0, visible: false };
    const key = JSON.stringify(next);
    if (key === sent) return;
    sent = key;
    place(next).catch(() => { sent = ''; });
  }

  function watch(on) {
    clearInterval(timer);
    added.disconnect();
    resize.disconnect();
    removeEventListener('resize', soon);
    if (!on) return;
    added.observe(document.body, { childList: true });
    for (const id of ['hsSheetLayer', 'hsToastLayer']) { const layer = document.getElementById(id); if (layer) added.observe(layer, { childList: true }); }
    resize.observe(root);
    if (target) { resize.observe(target); timer = setInterval(soon, LOOK_AGAIN_MS); }
    addEventListener('resize', soon);
  }

  return {
    set(element) {
      if (element === target) { soon(); return; }
      target = element || null;
      if (shown) { watch(true); if (target) soon(); else report(); }
    },
    /** While the divider is dragged the preview is away, so that it never lags behind. */
    moving(on) { moving = on; if (shown) report(); },
    again: soon,
    show() { shown = true; sent = ''; watch(true); report(); },
    hide() { shown = false; cancelAnimationFrame(frame); frame = 0; watch(false); report(); },
    get visible() { return sent.includes('"visible":true'); },
  };
}
