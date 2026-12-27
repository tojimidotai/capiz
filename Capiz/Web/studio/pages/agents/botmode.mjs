// Capiz › Agents: the Bot Mode card (DESIGN §2.5). Bot Mode is a Capiz setting (the deck of agent
// chats), not a Hermes one, so its switch works in the read-only test too.
//   State:  ctx.app.getState().botMode, followed through the chat core's hs:botmode-changed {enabled} event.
//   Switch: ctx.app.setBotMode(on) → {ok, enabled}: the chat core's one Bot Mode path (the same one Settings › Agents &
//           Bot Mode uses): it saves, shows or hides the deck button, loads the roster when turned on and raises
//           hs:botmode-changed. No page writes the settings object itself (HOOKS.md "__hsApp").
//   Open Bot Mode: ctx.app.openAgents() → the deck over the page (the button is off, with the reason, while Bot Mode is
//           off; rev-ux-1). Capiz's window has no toolbar Bot Mode button: this card is the way in.
// Stage 3 (T2 s3-card; DESIGN-3 §6.10): with `direct` (the hs.studio.flags.directChats surface, which has no deck) the
// card is "Direct chats and rooms": the same switch as "Show direct chats in the sidebar", the help text with the one
// bridge sentence, "{n} rooms" (chat-core's getTeam, when offered) and New room… (window.__hsTeam.openNewRoom, when a
// room module offers it). "Open Bot Mode" goes.

export function createBotModeCard({ ctx, t, direct = false }) {
  const { kit } = ctx;
  const h = kit.h;
  let enabled = false;
  let known = false;

  const toggle = kit.toggle({
    checked: false,
    label: direct ? t('directSwitch') : t('botModeTitle'),
    onChange: (next) => setEnabled(next),
  });
  const open = direct ? null : kit.button({ label: t('openBotMode'), kind: 'secondary', size: 'small', icon: 'agents', onClick: () => openDeck() });
  const newRoom = direct ? kit.button({ label: t('newRoomEllipsis'), kind: 'secondary', size: 'small', icon: 'room', onClick: () => { void globalThis.__hsTeam?.openNewRoom?.(); } }) : null;
  const rooms = direct ? h('span', { class: 'hs-ag-bot-rooms' }) : null;
  const note = h('p', { class: 'hs-ag-bot-note' });
  const row = kit.row({ id: 'bot-mode', leading: 'chats', title: direct ? t('directSwitch') : t('botModeTitle'), subtitle: direct ? t('directText') : t('botModeText'), accessory: toggle, wrap: direct });
  row.el.classList.add('hs-ag-bot-row');
  const actionsRow = direct ? h('div', { class: 'hs-ag-bot-actions' }, rooms, newRoom.el, note) : h('div', { class: 'hs-ag-bot-actions' }, open.el, note);
  const group = kit.insetGroup({ title: direct ? t('directGroup') : t('botModeGroup'), rows: [row, actionsRow] });
  group.el.classList.add('hs-ag-bot');
  if (direct) group.el.classList.add('is-direct');

  function renderRooms() {
    if (!direct) return;
    let team = null;
    try { team = globalThis.__hsApp?.getTeam?.() || null; } catch { team = null; }
    const count = Array.isArray(team?.rooms) ? team.rooms.length : null;
    rooms.textContent = count === null ? '' : t('roomsCount', { count });
    rooms.hidden = count === null;
    newRoom.el.hidden = typeof globalThis.__hsTeam?.openNewRoom !== 'function';
    if (ctx.readOnly) kit.disableForReadOnly?.(newRoom);
  }

  function renderState() {
    toggle.set(enabled);
    if (direct) {
      note.textContent = t('directNote');
      renderRooms();
      return;
    }
    note.textContent = known ? (enabled ? t('botModeOnNote') : t('botModeOffNote')) : '';
    // rev-ux-1: with Bot Mode off there is no deck to open; the button says why instead of sending the user to a
    // second switch in Settings. (Outside the app, `known` is false and the button still opens Settings.)
    open.set?.({ disabled: known && !enabled, disabledReason: known && !enabled ? t('botModeOpenOff') : '' });
  }

  function read() {
    let state = null;
    try { state = ctx.app.getState?.() || null; } catch { state = null; }
    if (state && typeof state.botMode === 'boolean') {
      enabled = state.botMode === true;
      known = true;
    } else {
      known = false; // no chat core (outside the app): the switch sends the user to Settings
    }
    renderState();
  }

  const onBot = (event) => {
    enabled = event?.detail?.enabled === true;
    known = true;
    renderState();
  };
  try { globalThis.addEventListener?.('hs:botmode-changed', onBot); } catch { /* no window outside the app */ }
  const onTeam = () => renderRooms();
  if (direct) {
    try {
      globalThis.addEventListener?.('hs:team-changed', onTeam);
      globalThis.addEventListener?.('hs:team-module', onTeam);
    } catch { /* no window outside the app */ }
  }

  function setBotMode(next) {
    if (typeof ctx.app.setBotMode === 'function') return ctx.app.setBotMode(next);
    if (typeof globalThis.__hsApp?.setBotMode === 'function') return globalThis.__hsApp.setBotMode(next);
    return null;
  }

  // Errors here are Capiz's own (no Hermes call), so the switch is put back by hand with Capiz wording instead of
  // the kit's "Hermes refused" roll-back toast.
  async function setEnabled(next) {
    const wanted = Boolean(next);
    let pending = null;
    try { pending = setBotMode(wanted); } catch { pending = Promise.resolve({ ok: false }); }
    if (pending == null) {
      // No chat core to ask (outside the app): send the user to Settings instead.
      ctx.app.openSettings('agents');
      setTimeout(renderState, 0);
      return;
    }
    let result = null;
    try { result = await pending; } catch { result = { ok: false }; }
    if (typeof result?.enabled === 'boolean') { enabled = result.enabled; known = true; }
    if (!result?.ok || enabled !== wanted) {
      setTimeout(renderState, 0);
      ctx.toast({ kind: 'error', title: direct ? t('directNotSaved') : t('botModeNotSaved'), detail: direct ? t('directNotSavedDetail') : t('botModeNotSavedDetail') });
      return;
    }
    renderState();
    if (direct) ctx.toast({ kind: 'success', title: enabled ? t('directOnToast') : t('directOffToast') });
    else ctx.toast({ kind: 'success', title: enabled ? t('botModeOnToast') : t('botModeOffToast') });
  }

  function openDeck() {
    const where = ctx.app.openAgents();
    if (where === 'settings') ctx.toast({ kind: 'info', title: t('botModeOffOpened'), detail: t('botModeOffOpenedDetail') });
    return where;
  }

  read();

  return {
    el: group.el,
    refresh: async () => read(),
    get enabled() { return enabled; },
    get known() { return known; },
    open: openDeck,
    dispose() {
      try {
        globalThis.removeEventListener?.('hs:botmode-changed', onBot);
        globalThis.removeEventListener?.('hs:team-changed', onTeam);
        globalThis.removeEventListener?.('hs:team-module', onTeam);
      } catch { /* ignore */ }
    },
  };
}
