// Capiz › Chat on the owner's phone: photos and files of the phone. They go to Capiz one after another and piece by piece (phone-line.mjs, `file`), and Capiz
// looks at each one like at a file that was dropped on the Mac. A photo is drawn anew before: it gets smaller, and the place where it was taken stays on the phone.

/** So many go along with one question (ChatLimit.files). */
const MOST = 10;
/** Capiz takes no larger one, and says so only for each file alone (ChatLimit.fileBytes). */
const LARGEST = 25 * 1024 * 1024;
/** The model sees less than half of it. An iPhone draws nothing with more than 16 million points. */
const SIDE = 3072;
/** What is drawn sharp, like a picture of the screen, stays as it is while it is no larger than this. */
const SHARP = 4 * 1024 * 1024;

const fail = (code) => new Error(code);

/** "IMG 1.HEIC" → "IMG 1.jpg": what is in it is what its name says. */
export const nameFor = (name, type) => {
  const end = { 'image/jpeg': 'jpg', 'image/png': 'png' }[type];
  const plain = name || 'Photo';
  return !end || (end === 'jpg' ? /\.jpe?g$/i : /\.png$/i).test(plain) ? plain : `${plain.replace(/\.[a-z0-9]{1,5}$/i, '')}.${end}`;
};
const isDrawn = ({ type, name }) => (/^image\//.test(type) || /\.(hei[cf]|jpe?g|png|webp|tiff?|avif)$/i.test(name)) && !/^image\/(gif|svg)/.test(type);

/** The picture as a new one, without what else stood in its file. */
async function redraw(file) {
  const address = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = address;
    await image.decode().catch(() => { throw fail('file_broken'); });
    const scale = Math.min(1, SIDE / Math.max(image.naturalWidth, image.naturalHeight, 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const pen = canvas.width && canvas.height ? canvas.getContext('2d') : null;
    if (!pen) throw fail('file_broken');
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    const made = (type, quality) => new Promise((done) => { canvas.toBlob(done, type, quality); });
    const sharp = file.type === 'image/png' ? await made('image/png') : null;
    if (sharp && sharp.size <= SHARP) return sharp;
    // JPEG has no holes: what shone through becomes white.
    pen.globalCompositeOperation = 'destination-over';
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    const photo = await made('image/jpeg', 0.9);
    canvas.width = canvas.height = 0;    // Safari keeps the memory of a canvas for a while
    if (!photo) throw fail('file_broken');
    return photo;
  } finally { URL.revokeObjectURL(address); }
}

/**
 * send({ chat, name, blob, onShare, signal }): { files, refused } of Capiz (phone-line.mjs). undo({ chat, file }): takes one away again.
 * → { el, pick(chat), paste(chat, blob), busy(chat), count(chat), draw(chat), onChange(fn) }: `el` shows what is on its way.
 */
export function createPhoneFiles({ kit, t, send, undo, prepare = redraw }) {
  const { h } = kit;
  const el = h('ul', { class: 'hs-lc-tray hs-phone-sending', aria: { label: t('phoneSending') }, hidden: true });
  let list = [];                         // { chat, name, blob, share, stop, node, draw }: in this order
  let seen = '';
  let changed = () => {};
  let line = Promise.resolve();          // one after another

  function chip(entry) {
    const note = h('small');
    const bar = h('i', { class: 'hs-lc-chip-bar', attrs: { 'aria-hidden': 'true' } });
    const words = t('composerRemove', { name: entry.name });
    entry.node = h('li', { class: 'hs-lc-chip' }, kit.spinner({ size: 14 }), h('span', { class: 'hs-lc-chip-words' }, h('b', { text: entry.name }), note),
      h('button', { class: 'hs-lc-x', title: words, aria: { label: words }, on: { click: () => { entry.stop.abort(); draw(); } } }, kit.icon('close', { size: 10 })), bar);
    entry.draw = () => {
      note.textContent = entry.share < 0 ? t('phoneSendingWait') : entry.share >= 1 ? t('phoneSendingLook') : t('phoneSendingShare', { share: `${Math.floor(entry.share * 100)}%` });
      bar.style.setProperty('--done', String(Math.max(0, entry.share)));
    };
    entry.draw();
  }
  function draw(chat = seen) {
    seen = chat;
    const mine = list.filter((entry) => entry.chat === chat && !entry.stop.signal.aborted);
    if (mine.length !== el.children.length || mine.some((entry, i) => el.children[i] !== entry.node)) el.replaceChildren(...mine.map((entry) => entry.node));
    el.hidden = !mine.length;
  }
  function gone(entry) {
    if (!list.includes(entry)) return;
    list = list.filter((other) => other !== entry);
    draw();
    changed();
  }
  async function bring(entry, out) {
    try {
      if (entry.stop.signal.aborted) { entry.told = true; return; }
      const blob = isDrawn(entry.blob) ? await prepare(entry.blob) : entry.blob;
      const onShare = (share) => { entry.share = share; entry.draw(); };
      onShare(0);
      if (blob.size > LARGEST) throw fail('file_big');
      const answer = await send({ chat: entry.chat, name: nameFor(entry.name, isDrawn(entry.blob) ? blob.type : ''), blob, onShare, signal: entry.stop.signal });
      entry.told = true;
      // Taken back in the last moment: Capiz had it already.
      if (entry.stop.signal.aborted) { for (const file of answer.files) await undo({ chat: entry.chat, file: file.id }).catch(() => {}); return; }
      out.files.push(...answer.files);
      out.refused.push(...answer.refused);
    } catch (error) {
      if (entry.stop.signal.aborted) { entry.told = true; return; }
      // What is wrong with one file is said with its name. Everything else is wrong with all of them.
      if (!/^file_/.test(error.message)) throw error;
      out.refused.push({ name: entry.name, code: error.message });
      entry.told = true;
    } finally { gone(entry); }
  }
  /** → what "chat.file.pick" answers on the Mac. */
  async function take(chat, blobs) {
    const out = { files: [], refused: blobs.slice(MOST).map(({ name }) => ({ name: name || 'Photo', code: 'file_many' })) };
    const mine = blobs.slice(0, MOST).map((blob) => ({ chat, name: blob.name || 'Photo', blob, share: -1, stop: new AbortController() }));
    mine.forEach(chip);
    list.push(...mine);
    draw();
    changed();
    const before = line;
    let done;
    line = new Promise((resolve) => { done = resolve; });
    await before;
    try { for (const entry of mine) await bring(entry, out); } catch (error) {
      const lost = mine.filter((entry) => !entry.told && !entry.stop.signal.aborted);
      for (const entry of lost) { entry.stop.abort(); gone(entry); }
      if (!out.files.length && !out.refused.length) throw error;
      // Some are there: they count, and the others are named.
      out.refused.push(...lost.map(({ name }) => ({ name, code: error.message })));
    } finally { done(); }
    return out;
  }

  let ask = null;
  return {
    el, draw,
    onChange(run) { changed = run; },
    /** Also one that was taken back, until it is certain that Capiz does not have it. */
    busy: (chat) => list.some((entry) => entry.chat === chat),
    get pending() { return list.length > 0; },
    count: (chat) => list.filter((entry) => entry.chat === chat && !entry.stop.signal.aborted).length,
    /** Has to be called in the tap itself: only then the phone opens its list (photos, camera, files). */
    async pick(chat) {
      ask?.remove();
      const input = h('input', { type: 'file', hidden: true, attrs: { multiple: '', 'aria-hidden': 'true', tabindex: '-1' } });
      ask = input;
      document.body.append(input);
      const files = await new Promise((resolve) => {
        input.addEventListener('change', () => resolve([...input.files]));
        input.addEventListener('cancel', () => resolve([]));
        input.click();
      });
      input.remove();
      return files.length ? take(chat, files) : { files: [], refused: [] };
    },
    paste: (chat, blob) => take(chat, [blob]),
  };
}
