// Capiz › Models: the inference engine of Chat and Code on this Mac (Capiz's own oMLX, the oMLX app, or another program), which models are here, and who
// uses which. The state comes from the app (mac-models.mjs) and needs no Hermes. While Hermes answers, its agents are listed too, in a part of
// their own (GET /api/profiles, a plain read); their models are changed where they always were, on the page Team. The app asks by itself before
// something is removed, and before another program is used.

import { cannotSetUp, macModels, modelMenu, otherEngine, otherInUse, selectModel, setupCard, setupErrorText } from '../../mac-models.mjs';
import { addEngine, answersNow, problemText, usedText } from './add-engine.mjs';
import { navStrings } from '../../i18n.mjs';
import { mergeRoster, providerName } from '../agents/logic.mjs';

export const page = Object.freeze({ id: 'models', title: 'Models', icon: 'cpu', scope: 'machine', tabs: Object.freeze([]) });

const WORKS = ['running', 'checking', 'waiting'];

export async function mount(root, ctx) {
  const { kit, fmt, t, common } = ctx;
  const { h } = kit;
  const nav = navStrings();
  const names = { chat: nav('local-chat'), code: nav('code') };
  let setup = macModels.get();
  let agents = null;            // of Hermes; null: Hermes is not there
  let offer = false;            // somebody with the oMLX app or another engine wants to see what Capiz's own would be
  let visible = false;
  let wish = false;                    // the sheet "Add engine" is to open as soon as the page has its state
  let asked = false;            // the app has answered, or can't

  const frame = kit.pageFrame({ page: 'models', title: t('title'), subtitle: t('subtitle'), icon: 'cpu' });
  frame.root.classList.add('hs-models');
  const card = setupCard({ goal: 'chat', whole: true });
  const unknown = kit.emptyState({ icon: 'cpu', title: t('unknown'), actions: [{ label: common('retry'), onClick: () => { void refresh(); } }] });
  // `mine`: what belongs to Capiz's own oMLX, while something else answers. Below the engine in use its models would look like those of that one.
  const [here, mine, uses, ofHermes] = [kit.insetGroup(), kit.insetGroup({ title: t('mine') }), kit.insetGroup(), kit.insetGroup()];
  mine.el.classList.add('hs-models-mine');
  for (const group of [uses, ofHermes]) group.el.classList.add('hs-models-uses');
  const openAdd = (more = {}) => { addEngine({ kit, fmt, t, common, toast: ctx.toast, ...more }); };
  const add = act({ label: t('addEngine'), icon: 'plus', size: 'regular', onClick: () => openAdd() });
  const title = (id) => h('h2', { id: `hsModels-${id}`, text: t(id) });
  const part = (id, ...inside) => h('section', { class: 'hs-models-part', aria: { labelledby: `hsModels-${id}` } }, ...inside);
  const parts = {
    engine: part('engine', h('div', { class: 'hs-models-head' }, h('div', null, title('engine'), h('p', { text: t('engineLine') })), add.el), card.node, here.el, mine.el),
    uses: part('uses', title('uses'), uses.el),
    hermes: part('hermes', title('hermes'), ofHermes.el),
  };
  frame.body.append(h('div', null, unknown, parts.engine, parts.uses, parts.hermes));
  root.append(frame.root);

  // ---------- what one can do ----------

  const failed = (code) => ctx.toast({ kind: 'error', title: setupErrorText(code) });
  async function busyWhile(handle, work) {
    handle?.set({ busy: true });
    try { await work(); } catch (error) { failed(String(error?.message || '')); } finally { handle?.set({ busy: false }); }
  }
  const call = (op, body, handle) => busyWhile(handle, async () => { const { ok, error } = await macModels.call(op, body); if (!ok) throw new Error(error); });
  const native = (op, body = {}) => globalThis.HSNative.call(op, body);

  const choose = (goal, model) => busyWhile(null, async () => { await native(`${goal}.prefs.set`, { model }); await macModels.refresh(); });
  function showOffer() {
    offer = true;
    draw();
    card.node.querySelector('.hs-k-setup-title').focus({ preventScroll: true });
    card.node.scrollIntoView({ block: 'nearest' });
  }

  // ---------- rows ----------

  /** A button that changes something. The read-only test turns it off and says why. */
  function act(options) {
    const handle = kit.button({ size: 'small', ...options });
    kit.disableForReadOnly(handle);
    return handle;
  }
  /** The menu behind the three dots; `items` is asked when it opens. */
  const more = (name, items) => act({ kind: 'plain', icon: 'more', title: t('more', { name }), onClick: (_event, me) => { void kit.showMenu(items(), me.el); } });
  const ends = (...handles) => h('span', { class: 'hs-models-ends' }, ...handles.filter(Boolean).map((handle) => handle.el));

  // A row is made anew only when it says something else, so that the news during a download take nobody's focus.
  const kept = new Map();
  function rowOf(key, facts, make) {
    const said = JSON.stringify(facts);
    if (kept.get(key)?.said !== said) kept.set(key, { said, row: make() });
    return kept.get(key).row;
  }
  function fill(group, rows) {
    if (rows.length === group.list.childElementCount && rows.every((row, i) => row.el === group.list.children[i])) return;
    const focused = group.el.contains(document.activeElement) ? document.activeElement : null;
    kit.keepFocus(group.el, () => group.setRows(rows));
    if (focused?.isConnected) focused.focus({ preventScroll: true });
    else if (focused && !group.el.contains(document.activeElement)) frame.root.querySelector('.hs-k-title').focus({ preventScroll: true });
  }

  const works = () => WORKS.includes(setup.job?.state);
  const busy = () => (works() ? { enabled: false, disabledReason: t('busy') } : {});
  const missing = () => setup.models.filter((model) => !model.here);
  /** Something that is not Capiz's own answers: the oMLX app or another engine. Its models are not in Capiz's list. */
  const outside = () => ['app', 'other'].includes(setup?.use);

  // ---------- another engine ----------

  /** The one that Capiz knows, by the port it has: also "once more" after it was started again. The app asks. */
  const useOther = (handle) => busyWhile(handle, async () => {
    const { name, port } = otherEngine(setup);
    const { ok, error } = await macModels.call('other.use', { port });
    // It is closed, asks for a key, or shares its port. The sheet has "Look again", and that says which of them it is.
    if (error === 'not_now') openAdd({ about: { port }, note: t('otherNotNow', { name }) });
    else if (!ok) throw new Error(error);
    else if (answersNow({ port })) ctx.toast({ kind: 'success', title: usedText(otherInUse(setup), t) });
  });
  /** The app looks at the engine in use too. Whoever looks in vain hears it. */
  const lookAgain = (handle) => busyWhile(handle, async () => {
    const { ok, error } = await macModels.call('other.look');
    if (!ok) throw new Error(error);
    await macModels.refresh();
    const now = otherInUse(setup);
    if (now) ctx.toast(now.problem ? { kind: 'error', title: problemText(now, t, fmt) } : { kind: 'success', title: t('isThere', now) });
  });
  // Every row of an engine has the ways to the others in its menu. The menu asks for the state of now: the row stays while that changes.
  const toApp = () => (setup.app && setup.use !== 'app' ? { id: 'app', title: t('useApp'), onSelect: () => call('use', { engine: 'app' }) } : null);
  /** Capiz's own can be chosen when all of it is here. While a job gets it, the card says how far it is. */
  const toOwn = () => (setup.job ? null : setup.engine.version && setup.models.some((model) => model.here) ? { id: 'own', title: t('useOwn'), onSelect: () => call('use', { engine: 'own' }) }
    : cannotSetUp(setup) ? null : { id: 'offer', title: t('setUpOwn'), onSelect: showOffer });
  const toOther = () => {
    const other = otherEngine(setup);
    return other ? [setup.use === 'other' ? null : { id: 'other', title: t('useName', other), onSelect: () => useOther() }, { id: 'forget', title: t('forget', other), onSelect: () => call('other.forget') }] : [];
  };
  const removeOwn = () => (setup.engine.version ? { id: 'remove', title: t('removeEngine'), ...busy(), onSelect: () => call('engine.remove') } : null);

  function otherRow() {
    const other = otherEngine(setup);
    const { name, problem, port } = other;
    const inUse = setup.use === 'other';
    const why = problemText(other, t, fmt);
    const line = !inUse ? t('otherKnown') : !problem ? t('otherLine') : problem === 'too_small' ? `${t('otherChatOnly')} ${why}` : why;
    // Here the number was typed in Capiz, so looking again would change nothing.
    const isTyped = problem === 'too_small' && other.kind === 'plain';
    const again = act({ label: t('lookAgain'), onClick: (_event, me) => { void lookAgain(me); } });
    const button = !inUse ? act({ label: t('use'), ariaLabel: t('useName', { name }), onClick: (_event, me) => { void useOther(me); } })
      : problem === 'changed' ? act({ label: t('useAgain'), onClick: (_event, me) => { void useOther(me); } })
        : isTyped ? act({ label: t('changeSize'), onClick: () => openAdd({ about: { port } }) }) : problem ? again : null;
    return rowOf('engine', ['other', inUse, name, line, problem, port], () => kit.row({ id: 'engine', wrap: true, leading: inUse && problem && problem !== 'too_small' ? 'warning' : 'server', title: name, subtitle: line,
      accessory: ends(button, more(name, () => (inUse ? [problem && !isTyped ? null : { id: 'look', title: t('lookAgain'), onSelect: () => lookAgain() }, toApp(), toOwn(), ...toOther(), removeOwn()] : toOther()))) }));
  }

  function engineRow() {
    const { use, engine, mac } = setup;
    if (use === 'other') return otherRow();
    if (use === 'app') {
      const items = () => [toOwn(), ...toOther(), removeOwn()];
      const some = items().some(Boolean);
      return rowOf('engine', ['app', some], () => kit.row({ id: 'engine', wrap: true, leading: 'server', title: t('appEngine'), subtitle: `${t('answers')} ${t('appLine')}`, accessory: ends(
        act({ label: t('openApp'), onClick: (_event, me) => { void busyWhile(me, () => native('chat.omlx.open')); } }), some ? more(t('appEngine'), items) : null) }));
    }
    // Capiz's own that waits for its model is shown too: it takes space, and can be removed. Without it, one that Capiz knows still has its way back.
    if (!engine.version) return otherEngine(setup) ? otherRow() : null;
    // Another file of the same version: macOS was changed since, and there is one for the new one.
    const newer = engine.newer && !mac.problem ? t(engine.offered === engine.version ? 'newerMac' : 'newer', { version: engine.offered, size: fmt.bytes(engine.download) }) : '';
    const able = setup.models.some((model) => model.here);
    const line = engine.broken ? t('broken') : [t(!able ? 'noModel' : engine.running ? 'running' : 'whenNeeded'), newer].filter(Boolean).join(' ');
    const lead = use === 'own' && able && !engine.broken ? t('answers') : '';
    return rowOf('engine', ['own', engine.version, lead, line, Boolean(newer), Boolean(mac.problem), works()], () => {
      const install = (label) => act({ label, disabled: works(), disabledReason: t('busy'), onClick: (_event, me) => { void call('engine.update', {}, me); } });
      return kit.row({ id: 'engine', wrap: true, leading: engine.broken ? 'warning' : 'server', title: t('ownEngine'), subtitle: [lead, t('ownVersion', { version: engine.version }), line].filter(Boolean).join(' '), accessory: ends(
        engine.broken ? act({ label: t('startAgain'), onClick: (_event, me) => { void call('engine.start', {}, me); } }) : null,
        engine.broken && !mac.problem ? install(t('installAgain')) : newer ? install(t('update')) : null,
        // One that hangs still counts as running, and only a person can tell. One that answers is left alone by this.
        more('oMLX', () => [setup.engine.running && !setup.engine.broken ? { id: 'again', title: t('startAgain'), ...busy(), onSelect: () => call('engine.start') } : null,
          toApp(), ...toOther(), removeOwn()])) });
    });
  }

  function modelRow(model) {
    const by = setup.use === 'own' ? ['chat', 'code'].filter((goal) => setup.uses[goal] === model.id) : [];
    const used = by.length === 2 ? t('usedByBoth') : by.length ? t('usedBy', { name: names[by[0]] }) : '';
    const line = [`${model.about}${model.sees ? `, ${t('sees')}` : ''}. ${fmt.bytes(model.bytes)}`, used].filter(Boolean).join('. ');
    return rowOf(`model:${model.id}`, [model.name, line], () => kit.row({ id: model.id, wrap: true, leading: 'cpu', title: model.name, subtitle: line,
      accessory: more(model.name, () => [{ id: 'remove', title: t('remove'), subtitle: t('frees', { size: fmt.bytes(model.bytes) }), onSelect: () => call('model.remove', { model: model.id }) }]) }));
  }

  /** What a download left behind that nobody goes on with. The one of a job belongs to its card. */
  const isLeft = (model) => !model.here && model.got > 0 && setup.job?.model !== model.id;
  function leftRow(model) {
    const size = fmt.bytes(model.got);
    return rowOf(`left:${model.id}`, [model.name, size], () => kit.row({ id: `left:${model.id}`, wrap: true, leading: 'download', title: model.name, subtitle: t('unfinished', { size }),
      accessory: more(model.name, () => [{ id: 'remove', title: t('remove'), subtitle: t('frees', { size }), onSelect: () => call('model.remove', { model: model.id }) }]) }));
  }

  /** The same list as "Select model" on the card, without the ones that are here. */
  const showMore = (anchor) => selectModel(setup, anchor, { without: true, choose: (model) => call('model.get', { model }) });

  // The free space changes all the time while something is loaded: only its text is written, the row stays.
  const freeText = h('span');
  function diskRow() {
    if (!setup.used && !setup.engine.version) return null;
    const free = t('free', { size: fmt.bytes(setup.mac.free) });
    if (freeText.textContent !== free) freeText.textContent = free;
    // Before the first one the card above offers it. Beside the app or another engine, and without Capiz's own, nothing would run it: then the engine's row offers all of it.
    // With Capiz's own there, the line below says that Chat and Code don't use what is downloaded here.
    const can = missing().length > 0 && setup.models.some((model) => model.here) && !cannotSetUp(setup) && (Boolean(setup.engine.version) || !outside());
    return rowOf('disk', [can, works(), setup.used], () => kit.row({ id: 'disk', leading: 'disk', title: setup.used ? t('disk', { size: fmt.bytes(setup.used) }) : freeText, subtitle: setup.used ? freeText : '',
      accessory: can ? act({ label: t('getMore'), icon: 'plus', disabled: works(), disabledReason: t('busy'), onClick: (_event, me) => { void showMore(me.el); } }) : null }));
  }

  const hermesRow = () => rowOf('hermes', [], () => kit.row({ id: 'hermes', leading: 'local-models', title: t('hermesModels'), subtitle: t('hermesLine'),
    accessory: kit.button({ size: 'small', label: t('open'), ariaLabel: nav('local-models'), onClick: () => { void ctx.router.go('local-models'); } }) }));

  /** Who, the model and where it runs, and the way to change it. */
  const useRow = (id, facts, { icon, name, line, model, place, change }) => rowOf(`use:${id}`, [name, line, model, place, ...facts], () => kit.row({ id: `use:${id}`, leading: icon, title: name, subtitle: line,
    meta: h('span', null, h('span', { text: model }), place ? h('small', { text: place }) : null), accessory: change?.() ?? h('span') }));   // an empty one keeps the columns

  function goalRow(goal) {
    const own = setup.use === 'own';
    const id = setup.uses[goal];
    const mine = setup.models.filter((model) => model.here);
    const other = otherInUse(setup);
    // Capiz's own oMLX answers only with a model that is here. What another engine or the app has is known only by its name.
    const model = own ? mine.find((entry) => entry.id === id)?.name : other ? kit.cleanText(fmt.fileModelName(id), 80) : setup.use === 'app' && id ? setup.models.find((entry) => entry.id === id)?.name ?? fmt.modelName(id) : '';
    // Until somebody picks one in Chat, a new chat takes the one that is loaded. Code has to be told.
    const loaded = goal === 'chat' && outside() && !id;
    const change = own && mine.length > 0;
    const place = loaded ? (other ? t('loadedIn', other) : t('whatIsLoaded')) : !model ? '' : other ? t('inOther', other) : t(own ? 'onThisMac' : 'inTheApp');
    return useRow(goal, [change], { icon: goal === 'chat' ? 'local-chat' : 'code', name: names[goal], line: t(goal === 'chat' ? 'newChats' : 'newSessions'),
      model: model || t(loaded ? 'automatic' : outside() ? 'notChosen' : 'noneYet'), place,
      change: change ? () => act({ label: t('change'), ariaLabel: t('changeFor', { name: names[goal] }), onClick: (_event, me) => {
        const others = missing().length ? [{ separator: true }, { id: ':more', title: t('getMore'), ...busy(), onSelect: () => showMore(me.el) }] : [];
        void kit.showMenu([...modelMenu(setup.models.filter((entry) => entry.here), { current: setup.uses[goal], choose: (next) => choose(goal, next) }), ...others], me.el);
      } }) : null });
  }

  function agentRow({ name, displayName, botTitle, model, provider }) {
    const title = kit.cleanText(botTitle || displayName || name, 64) || name;
    return useRow(`agent:${name}`, [], { icon: 'agents', name: title, line: t('agent'), model: fmt.modelName(model) || t('noneYet'),
      place: model && provider ? (provider === 'llamacpp' ? t('hermesEngine') : providerName(provider)) : '',
      change: () => kit.button({ size: 'small', label: t('change'), ariaLabel: t('changeFor', { name: title }), onClick: () => { void ctx.router.go('agents', { tab: 'model', params: { select: name } }); } }) });
  }

  function draw() {
    unknown.hidden = Boolean(setup) || !asked;
    parts.engine.hidden = parts.uses.hidden = !setup;
    parts.hermes.hidden = !agents;
    if (setup) {
      if (!outside() || setup.job) offer = false;           // a job has the card for itself, and when it is given up nobody asked again
      // The engine that gave up has a row with its buttons; the app and another engine need no offer, only who asks for it sees it.
      const quiet = !setup.job && (outside() ? !offer : setup.use === 'own' && setup.engine.broken);
      card.update(quiet ? null : setup);
      const own = [...setup.models.filter((model) => model.here).map(modelRow), ...setup.models.filter(isLeft).map(leftRow), diskRow()].filter(Boolean);
      const apart = outside();
      fill(here, [engineRow(), ...(apart ? [] : own)].filter(Boolean));
      fill(mine, apart ? own : []);
      mine.el.hidden = !apart || !own.length;
      const way = apart ? toOwn() : null;
      mine.setFooter(way?.id === 'own' ? t('mineHow', { choice: way.title }) : t('mineRests'));
      fill(uses, ['chat', 'code'].map(goalRow));
      const other = otherInUse(setup);
      uses.setFooter(other ? t('otherChoose', other) : outside() ? t('appChoose') : '');
    }
    fill(ofHermes, agents ? [hermesRow(), ...agents.map(agentRow)] : []);
  }

  // ---------- where it comes from ----------

  async function loadAgents() {
    const { signal } = ctx;
    try {
      const answer = await ctx.api.rest('/api/profiles', { profile: ctx.api.launch(), signal });
      agents = mergeRoster(answer, null);
    } catch {
      if (signal.aborted) return;
      agents = null;
    }
    draw();
  }
  async function refresh() {
    const agentsToo = loadAgents();
    setup = await macModels.refresh();
    asked = true;
    draw();
    if (wish && visible && setup) {
      add.el.focus({ preventScroll: true });          // the sheet gives the focus back to it
      openAdd();
    }
    wish = false;
    await agentsToo;
  }
  const offSetup = macModels.onChange((state) => { setup = state; draw(); });
  const agentsAgain = () => { if (visible) void loadAgents(); };
  const offStatus = ctx.api.onStatus((status) => { if (['ready', 'down'].includes(status)) agentsAgain(); });
  const EVENTS = ['hs:models-changed', 'hs:team-changed'];
  for (const name of EVENTS) globalThis.addEventListener(name, agentsAgain);
  let ready = Promise.resolve();
  draw();

  return {
    /** `add`: somebody chose "Use another engine" on the card in Chat or Code. That click looks for them. On the way back to this page nobody asked. */
    show({ params, reason } = {}) {
      visible = true;
      wish = Boolean(params?.add) && reason !== 'back';
      ready = refresh();
    },
    hide() { visible = false; offer = false; },
    refresh,
    get ready() { return ready; },
    debugState: () => ({ profile: null, tab: null, loaded: asked, counts: { models: setup?.models.filter((model) => model.here).length ?? 0, agents: agents?.length ?? 0 }, selected: null, errors: [], readOnlySkipped: [], use: setup?.use ?? null }),
    unmount() {
      offSetup();
      offStatus();
      for (const name of EVENTS) globalThis.removeEventListener(name, agentsAgain);
      frame.dispose();
      root.replaceChildren();
    },
  };
}
