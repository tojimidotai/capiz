// Capiz › Code: the pictures that the agent looked at, small below their step. A picture is fetched when it comes into sight, and a click
// shows it large. It comes from a file of the project or from the web: only the four plain kinds of picture are drawn, never an SVG.

const KINDS = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export function createShots({ kit, h, t, act }) {
  const waiting = new Map();                                       // button → what fetches its picture
  const watch = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) if (isIntersecting) { watch.unobserve(target); const load = waiting.get(target); waiting.delete(target); load?.(); }
  }, { rootMargin: '80px' });

  function large(src, name) {
    void kit.sheet({
      title: name || t('talkPicture'), size: 'large',
      body: h('div', { class: 'hs-code-pop hs-code-talk-large' }, h('img', { attrs: { src, alt: name || t('talkPicture') } })),
      actions: [{ id: 'close', label: t('talkPictureClose'), kind: 'cancel' }],
    });
  }

  /** Picture `n` of a step. */
  function one(session, item, n) {
    const name = kit.cleanText(item.target, 80);
    const label = name ? t('talkPictureOf', { name }) : t('talkPicture');
    let src = '';
    const el = h('button', { class: 'hs-code-talk-shot', title: label, aria: { label }, dataset: { state: 'waiting' }, on: { click: () => { if (src) large(src, name); else if (el.dataset.state === 'failed') void load(); } } }, kit.icon('image', { size: 14 }));
    const say = (text) => { el.title = text; el.setAttribute('aria-label', text); };
    async function load() {
      el.dataset.state = 'waiting';
      say(label);
      try {
        const { mime, base64 } = await act.picture({ session, item: item.id, n });
        const next = KINDS.has(mime) ? `data:${mime};base64,${base64}` : '';
        if (!kit.isSafeImageSrc(next)) throw new Error('bad_file');
        const picture = h('img', { attrs: { src: next, alt: '' } });
        await picture.decode();
        src = next;
        el.dataset.state = 'ready';
        el.replaceChildren(picture);
      } catch { el.dataset.state = 'failed'; say(`${label}. ${t('talkPictureGone')}`); }
    }
    waiting.set(el, load);
    watch.observe(el);
    return el;
  }

  return {
    one,
    /** The pictures of a step, in a row. */
    row: (session, item) => h('div', { class: 'hs-code-talk-shots' }, ...Array.from({ length: Math.min(item.pictures || 0, 12) }, (_, n) => one(session, item, n))),
    stop() { watch.disconnect(); },
    start() { for (const el of waiting.keys()) watch.observe(el); },
    /** Another conversation: what was not in sight yet is not fetched any more. */
    forget() { watch.disconnect(); waiting.clear(); },
  };
}
