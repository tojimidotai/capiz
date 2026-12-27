// Capiz › Code: the sheet "Set-up": what the set-up card asked for once can be seen and changed here later (a newer oh-my-pi,
// the port and the key of oMLX, the folder for skills and tools). It is drawn again whenever one of these changes. Capiz's own oMLX has
// no port to choose and no key to enter, and another engine has only its name here: it is chosen on the page Models.

import * as logic from './start-logic.mjs';

export function createTools(ctx) {
  const { h, t, kit, act, page, fmt, state } = ctx;
  let sheet = null;
  let box = null;
  let looked = false;                  // the person looked for a newer version while the sheet is open
  let editing = '';                    // '' | 'port' | 'key'
  let drawn = '';

  /** A click that asks the bridge; what goes wrong is said in its row. */
  function button(row, label, job, options = {}) {
    return kit.button({ label, size: 'small', ...options, onClick: async (_event, me) => {
      row.say('');
      me.set({ busy: true });
      try { await job(); } catch (error) { row.say(page.errorText(error).text); } finally { me.set({ busy: false }); }
    } }).el;
  }
  function row(title) {
    const text = h('p', { class: 'hs-code-start-small' });
    const bad = h('p', { class: 'hs-code-start-problem', role: 'alert', hidden: true });
    const side = h('div', { class: 'hs-code-start-tool-side' });
    const below = h('div', { class: 'hs-code-start-tool-below', hidden: true });
    return {
      el: h('section', { class: 'hs-code-start-tool' }, h('div', null, h('h3', { text: title }), text, bad), side, below),
      text: (value) => { text.textContent = value; },
      say: (value) => { bad.textContent = value; bad.hidden = !value; },
      side: (...nodes) => side.replaceChildren(...nodes.filter(Boolean)),
      below: (...nodes) => { below.replaceChildren(...nodes); below.hidden = !nodes.length; },
    };
  }
  /** One field with its button, below the row's text. */
  function form(line, { label, help, type = 'text', value = '', placeholder = '', save, read, wrong, send }) {
    const input = kit.textInput({ type, value, placeholder, onInput: () => field.setError('') });
    if (type === 'password') input.el.setAttribute('autocomplete', 'new-password');
    const field = kit.field({ label, help, control: input });
    const go = kit.button({ label: save, onClick: async () => {
      const good = read(input.value);
      if (good === null) { field.setError(wrong); input.focus(); return; }
      go.set({ busy: true });
      try { await send(good); input.set(''); editing = ''; draw(true); } catch (error) { field.setError(page.errorText(error).text); } finally { go.set({ busy: false }); }
    } });
    input.el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); go.click(); } });
    line.below(field.el, go.el);
    setTimeout(() => input.focus(), 0);
  }

  function draw(force = false) {
    if (!sheet) return;
    const { omp, omlx, key } = state;
    const picture = JSON.stringify([omp, omlx.state, omlx.port, omlx.error, omlx.own, page.other(), key.saved, looked]);
    if (picture === drawn && !force) return;
    const other = page.other();
    if (other) editing = '';                                     // what was being typed was for oMLX, and must not go anywhere now
    if (editing && !force) return;                               // never under the fingers of someone who types
    drawn = picture;

    const pi = row('oh-my-pi');
    const size = { got: fmt.bytes(omp.got || 0), size: fmt.bytes(omp.size || 0) };
    const busy = { looking: t('startToolsLooking'), downloading: t('startToolsLoading', size), checking: t('startToolsChecking') }[omp.state];
    const newer = omp.newer && omp.newer !== omp.version ? omp.newer : '';
    pi.text([omp.version ? t('startToolsVersion', { version: omp.version }) : '', busy || (newer ? t('startToolsNewer', { version: newer }) : looked && omp.state !== 'failed' ? t('startToolsNewest') : '')].filter(Boolean).join('. ').replace('..', '.'));
    if (omp.state === 'failed') pi.say(page.errorText(omp.error).text);
    pi.side(busy ? button(pi, t('startCancel'), () => act.ompCancel())
      : newer ? button(pi, t('startToolsGet'), () => act.ompDownload({ version: 'latest' }))
        : button(pi, t('startToolsLook'), async () => { await act.ompLook(); looked = true; draw(); }));

    const mlx = row(other || 'oMLX');
    const found = omlx.state === 'ready' || omlx.state === 'loading' || omlx.state === 'needs-key' || omlx.state === 'bad-key';
    if (other) mlx.text(t(omlx.state === 'ready' || omlx.state === 'loading' ? 'startToolsOther' : ['searching', 'unknown'].includes(omlx.state) ? 'startOtherLook' : 'startToolsOtherOff', { name: other }));
    else if (omlx.own) mlx.text(t('startToolsOwn'));
    else mlx.text(found ? (omlx.port ? t('startToolsFound', { port: String(omlx.port) }) : t('startToolsFoundBare')) : omlx.state === 'searching' ? t('startOmlxLook') : t('startToolsNotFound'));
    if (!found && omlx.error) mlx.say(page.errorText(omlx.error).text);
    if (other) mlx.side(button(mlx, t('startLookAgain'), () => act.omlxFind({})), kit.button({ label: t('startEngine'), size: 'small', onClick: () => { sheet?.close(); page.leave('models'); } }).el);
    else if (omlx.own) mlx.side(omlx.state === 'off' ? button(mlx, t('startOwnAgain'), page.startOwn) : null);
    else mlx.side(button(mlx, t('startSearchAgain'), () => act.omlxFind({})), kit.button({ label: t('startPortOpen'), size: 'small', onClick: () => { editing = editing === 'port' ? '' : 'port'; draw(true); } }).el);

    const lock = row(t('startToolsKey'));
    lock.text(t(key.saved ? 'startToolsKeySaved' : omlx.state === 'ready' ? 'startToolsKeyFree' : 'startToolsKeyNone'));
    if (omlx.state === 'bad-key') lock.say(page.errorText('bad_key').text);
    lock.side(kit.button({ label: t(key.saved ? 'startToolsKeyChange' : 'startToolsKeyEnter'), size: 'small', onClick: () => { editing = editing === 'key' ? '' : 'key'; draw(true); } }).el,
      key.saved ? button(lock, t('startToolsKeyRemove'), () => act.keyClear()) : null);

    const skills = row(t('startToolsSkills'));
    skills.text(t('startToolsSkillsNote'));
    skills.side(button(skills, t('startToolsShow'), () => act.show({ place: 'omp' })));

    if (editing === 'port') form(mlx, { label: t('startPort'), help: t('startPortHelp'), value: String(omlx.port || ''), placeholder: '8000', save: t('startPortUse'), read: logic.portOf, wrong: t('startPortBad'), send: (port) => act.omlxFind({ port }) });
    if (editing === 'key') form(lock, { label: t('startKey'), help: t('startKeyKeep'), type: 'password', save: t('startKeySave'), read: logic.keyOf, wrong: t('startKeyBad'), send: async (value) => { await act.keySet({ key: value }); await act.omlxFind({}); } });
    box.replaceChildren(pi.el, mlx.el, ...(omlx.own || other ? [] : [lock.el]), skills.el);
  }

  return {
    open() {
      if (sheet) return;
      looked = false;
      editing = '';
      drawn = '';
      box = h('div', { class: 'hs-code-pop hs-code-start-tools' });
      sheet = kit.sheet({ title: t('startToolsTitle'), body: box, size: 'medium', actions: [{ id: 'done', label: t('startToolsClose'), kind: 'cancel' }] });
      sheet.result.then(() => { sheet = null; box = null; });
      draw();
    },
    update() { draw(); },
  };
}
