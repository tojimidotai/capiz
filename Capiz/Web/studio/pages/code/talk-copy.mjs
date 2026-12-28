// Capiz › Code: "Copy" for an answer, a command, a piece of code.

const SHOWN = 1400;                                                  // how long "Copied" stands there

export function createCopy({ kit, h, t, page }) {
  /** Copies what `get()` gives at that moment; `told(true)` and later `told(false)` change the button. */
  async function copy(get, told) {
    try { await page.copy(get()); } catch { page.say(t('talkCopyFailed'), { kind: 'error' }); return; }
    told(true);
    setTimeout(() => told(false), SHOWN);
  }

  /** With a word, below an answer. */
  function words(get) {
    const button = kit.button({ label: t('talkCopyText'), kind: 'plain', size: 'small', icon: 'copy', className: 'hs-code-talk-quiet', onClick: () => copy(get, (done) => button.set({ label: t(done ? 'talkCopied' : 'talkCopyText'), icon: done ? 'check' : 'copy' })) });
    return button;
  }
  /** A box with code in it, and the button in its corner. */
  function box(code, label, get) {
    const el = h('button', { class: 'hs-code-talk-take', title: label, aria: { label }, on: { click: () => copy(get, look) } }, kit.icon('copy', { size: 13 }));
    function look(done) {
      el.replaceChildren(kit.icon(done ? 'check' : 'copy', { size: 13 }));
      el.title = done ? t('talkCopied') : label;
      el.setAttribute('aria-label', el.title);
    }
    return h('div', { class: 'hs-code-talk-code' }, code, el);
  }
  /** Every block of code in a drawn answer gets one. */
  function dress(root) {
    for (const pre of root.querySelectorAll('pre')) {
      const place = document.createComment('');
      pre.replaceWith(place);
      place.replaceWith(box(pre, t('talkCopyCode'), () => pre.textContent.replace(/\n$/, '')));
    }
    return root;
  }
  return { words, box, dress };
}
