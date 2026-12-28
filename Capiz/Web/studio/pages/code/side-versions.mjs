// Capiz › Code: versions, above the saved copies. A saved copy comes by itself and is for going back; a version is a milestone that the
// person names (git, only on this Mac: Capiz never sends one anywhere and never sets one back). The words of a version are data.

import { dayName } from './side-model.mjs';

/** So many are shown before "Show more"; one more than that needs no button. */
const FEW = 2;

/** around(change): draws while the saved copies below stay where they are. */
export function createVersions(ctx, tools, { around }) {
  const { kit, h, t, parts, act, page, state } = ctx;
  const el = h('section', { class: 'hs-code-side-versions', hidden: true, aria: { label: t('sideVersions') } });
  const name = kit.textInput({ placeholder: t('sideVersionHint'), onInput: () => ready() });
  name.el.maxLength = 200;
  name.el.setAttribute('aria-label', t('sideVersionName'));
  const save = kit.button({ label: t('sideVersionSave'), onClick: () => void send('gitSave') });
  // Return leads to the button: saving is a click of its own (Capiz takes no other).
  name.el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); if (!save.disabled) save.el.focus(); } });
  const form = h('div', { class: 'hs-code-side-name' }, name.el, save.el);
  const told = h('p', { class: 'hs-code-unseen', role: 'status' });

  let project = null;
  let git = null;                      // the last answer: { state, branch, files, versions }
  let error = null;
  let asked = 0;
  let sending = '';                    // '' | 'gitBegin' | 'gitSave'
  let pressed = '';                    // id of the version that was just saved: it is pressed in once
  let all = false;
  let why = '';                        // why nothing can be saved right now (whyNotBack)
  let drawn = '';

  function enter(id) { project = id; git = null; error = null; sending = ''; pressed = ''; all = false; drawn = ''; told.textContent = ''; name.set(''); }
  async function load() {
    const id = project;
    asked += 1;
    const turn = asked;
    let answer = null;
    let failed = null;
    try { answer = await act.git({ project: id }); } catch (caught) { failed = caught; }
    if (turn !== asked || project !== id || sending) return;
    git = answer || git;
    error = failed;
    draw();
  }
  async function send(command) {
    const id = project;
    const text = name.value.trim();
    const before = git?.versions?.[0]?.id;
    if (sending || (command === 'gitSave' && !text)) return;
    sending = command;
    asked += 1;                                                    // an answer that is still on its way is older than this
    draw();
    try {
      const answer = await act[command](command === 'gitSave' ? { project: id, text } : { project: id });
      if (project !== id) return;
      git = answer;
      error = null;
      // With nothing new there is no new version (CodeGit.save): then nothing is said to be saved, and the name stays in the field.
      const newest = answer.versions?.[0]?.id;
      if (newest && newest !== before) { pressed = newest; name.set(''); }
    } catch (caught) { if (project === id) page.fail(caught, { again: () => void send(command) }); }
    if (project !== id) return;
    sending = '';
    draw();
  }

  // ---------- drawing ----------
  const ready = () => save.set({ busy: sending === 'gitSave', disabled: Boolean(why) || !name.value.trim() });
  const row = (version, newest) => h('li', { class: newest ? 'is-newest' : null, dataset: { version: version.id } }, h('i', { class: 'hs-code-side-seal' }, kit.icon('check', { size: 10 })),
    h('b', { text: kit.cleanText(version.text, 200), title: kit.cleanText(version.text, 200) }), h('small', { text: dayName(version.at) === 'today' ? tools.clock(version.at) : tools.day(version.at), title: tools.when(version.at) }));
  const words = (title, text, action = null) => h('div', { class: 'hs-code-side-begin' }, h('i', { class: 'hs-code-side-seal is-empty' }), h('div', null, h('h3', { text: title }), h('p', { text }), action));

  function content() {
    if (error) {
      const said = page.errorText(error);
      const missing = said.code === 'git_missing';
      return [words(t(missing ? 'sideVersionsNoGit' : 'sideVersions'), missing ? `${said.text} ${t('sideVersionsGoOn')}` : said.text, kit.button({ label: t('sideLookAgain'), size: 'small', onClick: () => void load() }).el)];
    }
    if (!git) return [h('p', { class: 'hs-code-side-wait', role: 'status' }, kit.spinner({ size: 12 }), t('sideVersionsLoading'))];
    if (git.state === 'blocked') return [words(t('sideVersionsBlocked'), `${t('sideVersionsBlockedText')} ${t('sideVersionsGoOn')}`)];
    if (git.state === 'none') return [words(t('sideVersions'), t('sideVersionsBeginText'), kit.button({ label: t('sideVersionsBegin'), size: 'small', busy: Boolean(sending), disabled: Boolean(why), disabledReason: why ? t('sideVersionWait') : '', onClick: () => void send('gitBegin') }).el)];
    const { versions = [], files = 0 } = git;
    const open = files > 0 || !versions.length;
    const shown = all || versions.length <= FEW + 1 ? versions : versions.slice(0, FEW);
    const left = versions.length - shown.length;
    return [
      h('div', { class: 'hs-code-side-versions-head' }, h('h3', { text: t('sideVersions'), tabIndex: -1, title: git.branch ? t('sideVersionBranch', { name: kit.cleanText(git.branch, 60) }) : null }),
        h('small', { text: why && open ? t('sideVersionWait') : versions.length ? (files ? t('sideVersionFiles', { count: files }) : t('sideVersionClean')) : t('sideVersionNone') })),
      open ? form : null,
      shown.length ? h('ol', { class: 'hs-code-side-seals', tabIndex: all ? 0 : null, aria: { label: t('sideVersions') } }, ...shown.map((version, i) => row(version, i === 0))) : null,
      left > 0 ? kit.button({ label: t('sideShowMore', { count: left }), size: 'small', kind: 'plain', className: 'hs-code-side-more-seals', onClick: () => { all = true; draw(); el.querySelector('ol')?.focus({ preventScroll: true }); } }).el : null,
    ].filter(Boolean);
  }
  function draw(reason = why) {
    why = reason;
    const missing = !project || state.projects.find((entry) => entry.id === project)?.missing;
    const key = JSON.stringify([project, git, error?.message, sending, all, why, missing]);
    if (key === drawn) return;
    drawn = key;
    name.setDisabled(Boolean(why) || Boolean(sending));
    ready();
    const inside = el.contains(document.activeElement);
    around(() => {
      el.hidden = Boolean(missing);
      tools.redraw(el, () => el.replaceChildren(...content(), told));
    });
    if (!pressed) return;
    // The name goes from the field into the list, where it stays.
    const mine = [...el.querySelectorAll('[data-version]')].find((entry) => entry.dataset.version === pressed);
    pressed = '';
    if (!mine) return;
    parts.rise(mine);
    parts.stamp(mine.querySelector('.hs-code-side-seal'));
    told.textContent = t('sideVersionSaved', { name: mine.querySelector('b').textContent });
    if (inside && !el.contains(document.activeElement)) el.querySelector('h3')?.focus({ preventScroll: true });
  }

  return { el, enter, load: () => void load(), draw };
}
