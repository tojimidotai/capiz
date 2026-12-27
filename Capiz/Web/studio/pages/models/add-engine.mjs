// Capiz › Models: the sheet "Add engine". It asks the app which engines run on this Mac (setup.other.look), shows them, and lets one of them answer in
// Chat and Code (setup.other.use; the app asks once more in a window of its own). Each click is one command. The page sends a port and, for a program that
// does not say it, how much its model reads at once: never an address, a name or a key.

import { engineName, macModels, otherEngine, otherInUse, setupErrorText } from '../../mac-models.mjs';

/** The ones that people know, and how each lets others in. What was found needs no advice. */
const KNOWN = [['lmstudio', 'LM Studio'], ['ollama', 'Ollama'], ['llamacpp', 'llama.cpp']];
const START = 'llama-server -m model.gguf -c 32768';
const SIZE = { least: 4096, usual: 8192, most: 4_194_304 };      // tokens; the app takes no others
const FOR_CODE = 16_384;               // CodeLimit.leastContext
/** What stands in the way of one that was found, or of the one in use. Names of texts. */
const PROBLEMS = Object.freeze({ off: 'otherOff', changed: 'otherChanged', shared: 'otherShared', needs_key: 'otherKey', not_engine: 'otherNoEngine', omlx: 'otherOmlx', project: 'otherProject', too_small: 'otherSmall' });

/** A whole number as people write it ("32,768"), or null. */
export function wholeNumber(text, least, most) {
  const plain = String(text).trim().replace(/[\s,.’']/g, '');
  const value = /^\d{1,9}$/.test(plain) ? Number(plain) : NaN;
  return value >= least && value <= most ? value : null;
}

/** Whether this one answers in Chat and Code right now. One that has to be chosen once more does not. */
export function answersNow({ port }) {
  const now = otherInUse(macModels.get());
  return now?.port === port && (!now.problem || now.problem === 'too_small');
}
/** What is the matter with an engine, in words, or ''. A program of the kind `plain` mostly does not say how much its model reads: the number was typed
 *  here, so it is changed here and not in the program. */
export function problemText({ problem, kind, name, context }, t, fmt) {
  const key = problem === 'too_small' && kind === 'plain' ? 'otherSmallTyped' : PROBLEMS[problem];
  return key ? t(key, { name, count: fmt.num(context ?? 0), code: fmt.num(FOR_CODE) }) : '';
}
/** What "Use" has reached. The page can't see whether the engine has a model, so this promises no answer. */
export const usedText = ({ name, problem }, t) => t(problem === 'too_small' ? 'nowChatOnly' : 'nowUsed', { name });

/**
 * Opens the sheet and looks at once: that is what the click was for. `about`: the sheet is about this engine that Capiz knows, { port }, so it looks at its
 * port, which can be an unusual one. `note`: what to say instead of looking, because the click was for something else; the next one looks.
 */
export function addEngine({ kit, fmt, t, common, toast, about = null, note = '' }) {
  const { h } = kit;
  let found = [];
  let busy = false;                    // one command at a time
  let first = true;                    // the look that opening the sheet begins
  const typed = new Map();             // port: the number of tokens in its field, for when the rows are made anew
  const said = h('p', { class: 'hs-models-said', role: 'status' });
  const list = kit.insetGroup();
  const how = h('dl', { class: 'hs-models-how' });
  const problem = h('p', { class: 'hs-models-problem', role: 'alert', hidden: true });
  const port = kit.textInput({ placeholder: '1337' });
  port.el.inputMode = 'numeric';
  const lookThere = kit.button({ label: t('lookThere'), onClick: (_event, me) => { void lookAt(me); } });
  const field = kit.field({ label: t('port'), help: t('portHelp'), control: h('div', { class: 'hs-models-port' }, port.el, lookThere.el) });
  port.el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); void lookAt(lookThere); } });

  const tell = (text) => { problem.textContent = text; problem.hidden = !text; };
  async function one(handle, op, body) {
    if (busy) return null;
    busy = true;
    tell('');
    handle?.set({ busy: true });
    const answer = await macModels.call(op, body);
    busy = false;
    handle?.set({ busy: false });
    return answer;
  }

  async function look(handle, body = {}) {
    if (busy) return;
    said.replaceChildren(kit.spinner({ size: 12 }), h('span', { text: t('looking') }));
    const { ok, error, reply } = await one(handle, 'other.look', body);
    const news = Array.isArray(reply?.found) ? reply.found.filter((entry) => Number.isInteger(entry?.port)) : [];
    // One port was asked: the others that were found stay.
    found = body.port ? [...news, ...found.filter((entry) => entry.port !== body.port)] : news;
    draw(ok && body.port && !news.length ? t('nothingThere', { port: String(body.port) }) : '');
    if (!ok) tell(setupErrorText(error));
    // The sheet puts the focus into its only field. Who has something to choose from starts there (the kit does it after 20 ms).
    if (first && ok) setTimeout(() => { if (!port.value) list.el.querySelector('button')?.focus({ preventScroll: true }); }, 30);
    first = false;
  }
  function lookAt(handle) {
    const number = wholeNumber(port.value, 1, 65_535);
    field.setError(number ? '' : t('portWrong'));
    if (!number) { port.focus(); return null; }
    return look(handle, { port: number });
  }

  /** "Use", and "Change the number" for the one that is in use: the same command. */
  async function use(entry, name, size, handle) {
    const used = answersNow(entry);
    const context = size ? wholeNumber(size.input.value, SIZE.least, SIZE.most) : null;
    size?.field.setError(context ? '' : t('sizeWrong', { least: fmt.num(SIZE.least), most: fmt.num(SIZE.most) }));
    if (size && !context) { size.input.focus(); return; }
    const answer = await one(handle, 'other.use', { port: entry.port, ...(context ? { context } : {}) });
    if (!answer) return;
    // The usual reason for a no is that the program is gone since the search.
    if (!answer.ok) { tell(answer.error === 'not_now' ? t('otherGone', { name }) : setupErrorText(answer.error)); return; }
    // "No" in the window of the app is no error: then nothing has changed, and the sheet stays.
    const now = otherInUse(macModels.get());
    if (!answersNow(entry) || (used && now.context !== context)) return;
    sheet.close();
    toast({ kind: 'success', title: usedText(now, t) });
  }

  /** How much its model reads at once, for a program that does not say it. Nobody is asked twice: one that Capiz knows keeps its number until somebody changes it. */
  function sizeOf(entry, name, used, press, go) {
    const known = otherEngine(macModels.get());
    if (entry.kind !== 'plain' || entry.context || (!used && known?.port === entry.port && known.name === name)) return null;
    const start = fmt.num((used && known.context) || SIZE.usual);
    const input = kit.textInput({ value: typed.get(entry.port) ?? start, onInput: (value) => { typed.set(entry.port, value); } });
    input.el.inputMode = 'numeric';
    input.el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); go(); } });
    const field = kit.field({ label: t('size'), help: used ? t('sizeHelpNow', { code: fmt.num(FOR_CODE) }) : t('sizeHelp', { usual: fmt.num(SIZE.usual), code: fmt.num(FOR_CODE) }),
      control: used ? h('div', { class: 'hs-models-port' }, input.el, press.el) : input });
    return { input, field };
  }

  function rowsOf(entry) {
    const name = engineName(entry);
    const why = problemText({ ...entry, name }, t, fmt);
    const used = answersNow(entry);
    const go = () => { void use(entry, name, size, press); };
    const press = why ? null : kit.button({ label: t(used ? 'changeSize' : 'use'), kind: used ? 'secondary' : 'primary', size: 'small', ariaLabel: used ? '' : t('useName', { name }), onClick: go });
    const size = press && sizeOf(entry, name, used, press, go);
    const row = kit.row({ id: `found:${entry.port}`, wrap: true, leading: why ? 'warning' : 'server', title: name,
      subtitle: [t('atPort', { port: String(entry.port) }), why].filter(Boolean).join('. '), accessory: used ? kit.badge({ text: t('inUse'), tone: 'ok' }) : press });
    return size ? [row, h('div', { class: 'hs-models-size', role: 'listitem' }, size.field)] : [row];
  }

  function draw(says = '') {
    const names = found.map(engineName);
    said.replaceChildren(h('span', { text: says || t(found.length ? 'found' : 'foundNone') }), h('span', { class: 'hs-k-visually-hidden', text: found.length && !says ? `: ${names.join(', ')}` : '' }));
    list.setRows(found.flatMap(rowsOf));
    how.replaceChildren(...KNOWN.filter(([kind]) => !found.some((entry) => entry.kind === kind)).flatMap(([kind, name]) => [h('dt', { text: name }),
      h('dd', null, h('span', { text: t(`how_${kind}`) }), kind === 'llamacpp' ? h('code', { text: START }) : null)]));
    howPart.hidden = !how.childElementCount;
  }

  const howPart = h('section', { class: 'hs-models-more', aria: { labelledby: 'hsModels-how' } }, h('h3', { id: 'hsModels-how', text: t('how') }), how);
  const sheet = kit.sheet({ title: t('addEngine'), subtitle: t('addLine'), body: h('div', { class: 'hs-models-add' }, said, list, problem, howPart, field, h('p', { class: 'hs-models-only', text: t('onlyHere') })),
    actions: [{ id: 'again', label: t('lookAgain') }, { id: 'close', label: common('close'), kind: 'cancel' }],
    onAction: (id) => (id === 'again' ? again().then(() => false) : null) });
  const again = () => look(null, about ? { port: about.port } : {});
  draw(note);
  if (!note) void again();
  return sheet;
}
