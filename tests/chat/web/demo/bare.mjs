// A page without design that shows what is in the state. The demo uses it only while index.mjs (or window.html) does not exist, and
// prose.test.mjs uses it to try the text in the real WebKit.
import { collect, helpOf } from '/web/studio/pages/local-chat/engine.mjs';
import { createPlain, createProse } from '/web/studio/pages/local-chat/prose.mjs';

export async function mountWith(root, ctx, engine, { small = false } = {}) {
  const { kit: { h }, t } = ctx;
  const { state, act } = engine;
  const errors = [];
  const addressOf = (picture) => `data:${picture.mime};base64,${picture.base64}`;
  const box = h('div');
  const tell = (error) => errors.push(error.message);
  root.replaceChildren(h('div', { class: 'demo-bare' }, box));
  const shown = new Map();             // message id: { el, prose, plain }
  let chat = null;
  const field = h('textarea', { placeholder: 'Write a message', attrs: { 'data-hs-drop': 'local-chat', 'aria-label': 'Message' }, on: { input: () => engine.saveDraft(field.value) } });
  const button = (label, run) => h('button', { text: label, on: { click: () => Promise.resolve(run()).catch(tell) } });
  const parts = { head: h('div'), thread: h('div'), foot: h('div') };
  box.append(parts.head, parts.thread, field, parts.foot);

  function message(entry) {
    if (!shown.has(entry.id)) {
      const made = { el: h('section', { class: `is-${entry.role}`, dataset: { message: entry.id } }), info: h('small') };
      if (entry.role === 'model') {
        made.plain = createPlain();
        made.prose = createProse({ t, copyText: (text) => act.copy({ text }), onLink: (url) => act.link({ chat, url }).catch(tell), onMark: (mark, { near }) => { errors.push(`mark ${mark.key}: ${near}`); },
          loadPicture: async (mark) => addressOf(mark.picture ? await act.webPicture({ chat, n: mark.n, k: mark.picture.k }) : await act.filePicture({ chat, file: mark.file })) });
        made.think = h('details', null, h('summary', null, 'Thinking'), made.plain.el);
        made.el.append(made.think, made.prose.el, made.info);
      } else made.el.append(h('div', { text: entry.text }), made.info);
      shown.set(entry.id, made);
    }
    const made = shown.get(entry.id);
    if (entry.role === 'user') { made.info.textContent = [`${entry.ver.at} of ${entry.ver.of}`, ...entry.files.map((file) => `${state.open.file(file.id)?.name} ${file.from} to ${file.to}`)].join(' · '); return made.el; }
    made.think.hidden = !entry.thinking;
    made.plain.draw(entry.thinking);
    made.prose.draw({ text: entry.text, growing: entry.end === undefined, answer: entry, sources: state.open.sources, files: state.open.files });
    made.info.textContent = [`${entry.ver.at} of ${entry.ver.of}`, entry.how, entry.end ?? 'running', ...entry.steps.map((step) => `${step.kind} ${step.words ?? step.n}: ${step.state}`), entry.error ? `${t(`error_${entry.error}`)} [${helpOf(entry.error, { small }) ?? 'no button'}]` : ''].filter(Boolean).join(' · ');
    return made.el;
  }
  function draw(note) {
    const { open } = state;
    if ((open?.id ?? null) !== chat) { chat = open?.id ?? null; shown.clear(); parts.thread.replaceChildren(); field.value = open?.draft ?? ''; }
    if (note.has('draft') && open) field.value = open.draft;
    if (note.onlyGrew) { for (const id of note.messages) { const entry = open?.find(id); if (entry) message(entry); } return; }
    parts.head.replaceChildren(h('h2', null, state.phase === 'ready' ? open?.chat?.title || 'New chat' : state.phase), h('small', null, `oMLX: ${state.omlx?.state ?? '?'} · key ${state.key?.saved} · ${state.chats.length} chats · voice ${state.voice?.can}${state.voice?.listening ? ', listening' : ''}${state.voice?.reading ? ', reading aloud' : ''}`));
    if (open) {
      const list = open.messages.map(message);
      const line = open.firstKept && shown.get(open.firstKept)?.el;
      if (list.length !== parts.thread.children.length || list.some((el, i) => parts.thread.children[i] !== el)) parts.thread.replaceChildren(...list);
      parts.thread.querySelector('hr.demo-kept')?.remove();
      if (line) line.before(h('hr', { class: 'demo-kept' }));
      const { live } = open;
      parts.foot.replaceChildren(h('small', null, [`phase ${live.phase}`, live.read && `${live.read.done} of ${live.read.total}`, live.quiet && 'quiet', open.heard.now && `heard: ${open.heard.now}`, ...open.refused.map((file) => `${file.name}: ${t(`error_${file.code}`)}`), ...open.files.map((file) => `${file.name} ${file.state} ${file.done} of ${file.pages}`)].filter(Boolean).join(' · ')),
        button('Send', async () => { const text = field.value; field.value = ''; await act.send({ chat, text, files: open.files.filter((file) => !file.sent).map(({ id }) => ({ id })) }); }), button('Stop', () => act.stop({ chat })), button('Add a file', () => act.filePick({ chat })));
    }
  }
  let hidden = false;
  const link = collect(engine, { draw, paused: () => hidden });
  return {
    ready: engine.start(),
    show: () => { hidden = false; link.redraw(); },
    hide: () => { hidden = true; act.open({ chat: null }).catch(tell); },
    debugState: () => ({ errors, chat }),
    inner: { shown, link, go: (...where) => { errors.push(`go ${where[0]}`); } },
  };
}
