// Capiz › Tools › the two cards under the list (DESIGN §6.4; skills-tools §5).
//   Terminal      — GET /api/tools/terminal/backends?profile= (Tier A; Hermes probes Docker only when a CLI exists),
//                   pick → confirm when the backend is not ready → PUT /api/tools/terminal/backend. It applies to every
//                   surface of the agent, chat apps included, so the card and the confirm say so.
//   Computer use  — machine-wide. The status is read only on "Check status" (Hermes runs the helper app three times to
//                   answer), never on open and never in the read-only test. Grant → confirm → POST …/permissions/grant →
//                   toast "approve in System Settings" → poll computer-use-grant (tasks.mjs) → check again. A missing
//                   helper is installed by turning the Computer use toolset on (install-on-enable) or by its post-setup.

export function createCards(env) {
  const { ctx, kit, t, model } = env;
  const h = kit.h;
  const terminal = { profile: null, loaded: false, loading: null, error: null, data: { active: '', list: [] }, gen: 0, busy: '' };
  const cu = { status: null, checking: false, error: null, checkedAt: 0, granting: false, checkSeq: 0 };

  const terminalHost = h('section', { class: 'hs-tools-card', id: 'hsToolsTerminal', dataset: { section: 'terminal' } });
  const computerHost = h('section', { class: 'hs-tools-card', id: 'hsToolsComputer', dataset: { section: 'computer-use' } });
  const el = h('div', { class: 'hs-tools-cards' }, terminalHost, computerHost);

  // ---------- terminal ----------
  function resetTerminal() {
    terminal.gen += 1;
    Object.assign(terminal, { loaded: false, loading: null, error: null, data: { active: '', list: [] }, busy: '' });
  }

  function load({ force = false } = {}) {
    const profile = env.profile();
    if (terminal.profile !== profile) { resetTerminal(); terminal.profile = profile; }
    if (terminal.loading) return terminal.loading;
    if (terminal.loaded && !force) { render(); return Promise.resolve(); }
    const gen = ++terminal.gen;
    if (!terminal.loaded) renderTerminal();
    const promise = (async () => {
      try {
        const payload = await env.read('/api/tools/terminal/backends', { profile });
        if (gen !== terminal.gen) return;
        terminal.data = model.normaliseBackends(payload);
        terminal.loaded = true;
        terminal.error = null;
      } catch (error) {
        if (gen !== terminal.gen) return;
        if (env.isAbort(error)) { terminal.loading = null; return; }
        terminal.error = error;
      }
      terminal.loading = null;
      renderTerminal();
    })();
    terminal.loading = promise;
    return promise;
  }

  function backendBadge(row) {
    if (row.status === 'needs_setup') return kit.badge({ text: t('backendNeedsSetup'), tone: 'warn' });
    if (row.status === 'unavailable') return kit.badge({ text: t('backendUnavailable'), tone: 'danger' });
    return kit.badge({ text: t('backendReady'), tone: 'ok' });
  }

  function statusWord(row) {
    return { needs_setup: t('backendNeedsSetup'), unavailable: t('backendUnavailable') }[row.status] || t('backendReady');
  }

  function radio(on) {
    return h('span', { class: ['hs-tools-radio', on ? 'is-on' : null], attrs: { 'aria-hidden': 'true' } });
  }

  async function pickBackend(row) {
    if (ctx.readOnly || terminal.busy || row.active) return;
    const agent = env.profile();
    if (model.backendNeedsConfirm(row)) {
      const ok = await kit.confirm({
        title: row.status === 'unavailable' ? t('terminalConfirmUnavailable', { backend: row.label }) : t('terminalConfirmTitle', { backend: row.label }),
        message: row.detail || (row.status === 'unavailable' ? t('terminalUnavailableText') : t('terminalNeedsSetupText')),
        bullets: [t('terminalBulletEverywhere', { agent }), t('terminalBulletFails')],
        confirmLabel: t('terminalUse', { backend: row.label }),
        tone: 'primary',
      });
      if (!ok) return;
    }
    if (agent !== env.profile()) return;
    terminal.busy = row.name;
    renderTerminal();
    try {
      const res = await ctx.api.rest('/api/tools/terminal/backend', { method: 'PUT', profile: agent, body: { backend: row.name } });
      ctx.toast({ kind: 'success', title: t('terminalSet', { agent, backend: row.label }), detail: t('terminalSetDetail') });
      if (agent === env.profile()) {
        const name = String(res?.backend || row.name);
        terminal.data.active = name;
        for (const item of terminal.data.list) item.active = item.name === name;
      }
    } catch (error) {
      if (!env.isAbort(error)) ctx.toast({ kind: 'error', title: t('terminalFailed', { backend: row.label }), detail: String(error?.fullMessage ?? error?.message ?? '') || kit.errorTitle(error) });
    } finally {
      terminal.busy = '';
      renderTerminal();
      void load({ force: true });
    }
  }

  function renderTerminal() {
    const agent = env.profile();
    let body;
    if (!terminal.loaded) {
      body = terminal.error
        ? kit.errorState({ error: terminal.error, onRetry: () => { terminal.error = null; void load({ force: true }); renderTerminal(); } })
        : kit.skeleton({ kind: 'rows', count: 4 });
      const caption = h('div', { class: 'hs-tools-card-caption', text: t('terminalTitle') });
      terminalHost.replaceChildren(caption, body);
      return;
    }
    const ro = ctx.readOnly;
    const rows = terminal.data.list.map((row) => {
      const busy = terminal.busy === row.name;
      const handle = kit.row({
        id: row.name,
        leading: radio(row.active),
        title: row.label,
        subtitle: row.detail || row.description,
        meta: row.active ? t('backendInUse') : '',
        accessory: busy ? kit.spinner({ size: 12, label: t('terminalSaving') }) : backendBadge(row),
        onOpen: ro || row.active ? null : () => { void pickBackend(row); },
        ariaLabel: row.active ? t('backendRowInUse', { name: row.label, status: statusWord(row) }) : t('backendRowLabel', { name: row.label, status: statusWord(row) }),
      });
      handle.el.classList.add('hs-tools-backend');
      handle.el.classList.toggle('is-active', row.active);
      if (row.description && row.detail) handle.el.title = row.description;
      return handle;
    });
    const footer = ro ? `${t('terminalFooter', { agent })} ${ctx.common('readOnlyReason')}` : t('terminalFooter', { agent });
    const group = kit.insetGroup({ title: t('terminalTitle'), rows, footer });
    group.el.classList.add('hs-tools-wrap');
    if (!rows.length) group.setRows([kit.row({ title: t('terminalNone') })]);
    terminalHost.replaceChildren(group.el);
  }

  // ---------- computer use ----------
  const toolsetRow = () => env.row('computer_use');

  async function check() {
    if (!env.allows('never')) return;
    if (cu.checking) return;
    const seq = ++cu.checkSeq;
    cu.checking = true;
    renderComputer();
    try {
      // Not tied to the page signal: the helper runs once whatever happens to the page, so keep its answer.
      const status = await ctx.api.rest('/api/tools/computer-use/status', { profile: env.profile(), timeoutMs: 45_000 });
      if (seq !== cu.checkSeq) return;
      cu.status = status;
      cu.error = null;
      cu.checkedAt = Date.now();
    } catch (error) {
      if (seq !== cu.checkSeq || env.isAbort(error)) return;
      cu.error = error;
    } finally {
      if (seq === cu.checkSeq) cu.checking = false;
      renderComputer();
    }
  }

  async function grant() {
    if (ctx.readOnly || cu.granting) return;
    const ok = await kit.confirm({
      title: t('cuGrantConfirmTitle'),
      message: t('cuGrantConfirmMessage'),
      bullets: [t('cuGrantBullet1'), t('cuGrantBullet2')],
      confirmLabel: t('cuGrantConfirm'),
      tone: 'primary',
    });
    if (!ok) return;
    const profile = env.profile();
    cu.granting = true;
    renderComputer();
    let started = false;
    try {
      const res = await ctx.api.rest('/api/tools/computer-use/permissions/grant', { method: 'POST', profile });
      ctx.toast({ kind: 'info', title: t('cuGrantToast'), detail: t('cuGrantToastDetail'), duration: 8000 });
      started = true;
      env.tasks.grant({ action: String(res?.name || 'computer-use-grant'), profile });
    } catch (error) {
      if (!env.isAbort(error)) ctx.toast({ kind: 'error', title: t('cuGrantFailed'), detail: String(error?.fullMessage ?? error?.message ?? '') || kit.errorTitle(error) });
    } finally {
      if (!started) { cu.granting = false; renderComputer(); }
    }
  }

  /** tasks.mjs calls this when the grant child ended. */
  function afterGrant(result) {
    cu.granting = false;
    if (result.status === 'ok') ctx.toast({ kind: 'success', title: t('cuGrantDone') });
    else if (result.status === 'failed') ctx.toast({ kind: 'warning', title: t('cuGrantNotDone'), detail: t('cuGrantNotDoneDetail') });
    else ctx.toast({ kind: 'warning', title: t('cuGrantUnknown'), detail: t('cuGrantUnknownDetail') });
    renderComputer();
    void check();
  }

  /** A post-setup finished: a newly installed helper changes the status, so re-check when the user had checked before. */
  function afterSetup(key) {
    if (key === 'cua_driver' && (cu.status || cu.error) && env.allows('never')) void check();
    else renderComputer();
  }

  function installRow(state) {
    const agent = env.profile();
    const row = toolsetRow();
    const on = Boolean(row?.enabled);
    const button = on
      ? kit.button({ label: t('cuInstall'), icon: 'download', size: 'small', onClick: () => env.tasks.startPostSetup({ key: 'cua_driver', toolset: 'computer_use', label: row?.label || t('cuTitle'), profile: agent }) })
      : kit.button({ label: t('cuTurnOn'), size: 'small', onClick: () => turnOn() });
    kit.disableForReadOnly(button);
    if (env.tasks.running('post-setup')) button.setDisabled(true, t('installBusy'));
    if (!row) button.setDisabled(true, t('cuNoToolset', { agent }));
    void state;
    return kit.row({ leading: 'download', title: t('cuInstallRow'), subtitle: on ? t('cuInstallOnText') : t('cuInstallOffText', { agent }), accessory: button });
  }

  async function turnOn() {
    const row = toolsetRow();
    if (!row || ctx.readOnly) return;
    try {
      await env.setEnabled('computer_use', true);
    } catch (error) {
      if (!env.isAbort(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: String(error?.fullMessage ?? error?.message ?? '') });
    }
  }

  function renderComputer() {
    const agent = env.profile();
    const ro = !env.allows('never');
    const state = cu.status ? model.computerUseState(cu.status) : 'unknown';
    const checkButton = kit.button({
      label: cu.checking ? t('cuChecking') : (cu.status || cu.error ? t('cuCheckAgain') : t('cuCheck')),
      size: 'small', icon: 'refresh', busy: cu.checking,
      onClick: () => { void check(); },
    });
    if (ro) checkButton.setDisabled(true, t('cuReadOnly'));
    if (cu.granting) checkButton.setDisabled(true, t('cuGrantWaiting'));
    let title;
    let subtitle;
    let dot;
    if (cu.error && !cu.status) {
      title = t('cuError');
      subtitle = String(cu.error?.fullMessage ?? cu.error?.message ?? '') || kit.errorTitle(cu.error);
      dot = kit.statusDot({ tone: 'danger' });
    } else if (state === 'unknown') {
      title = t('cuNotChecked');
      subtitle = ro ? t('cuReadOnly') : t('cuNotCheckedText');
      dot = kit.statusDot({ tone: 'neutral' });
    } else if (state === 'unsupported') {
      title = t('cuUnsupported');
      subtitle = t('cuUnsupportedText');
      dot = kit.statusDot({ tone: 'neutral' });
    } else if (state === 'missing') {
      title = t('cuMissing');
      subtitle = t('cuMissingText');
      dot = kit.statusDot({ tone: 'warn' });
    } else if (state === 'error') {
      title = t('cuError');
      subtitle = String(cu.status?.error || '');
      dot = kit.statusDot({ tone: 'danger' });
    } else if (state === 'needs-grant') {
      title = t('cuNeedsGrant');
      subtitle = cu.status?.version ? t('cuVersion', { version: cu.status.version }) : t('cuNeedsGrantText');
      dot = kit.statusDot({ tone: 'warn' });
    } else {
      title = t('cuReady');
      subtitle = cu.status?.version ? t('cuVersion', { version: cu.status.version }) : t('cuReadyText');
      dot = kit.statusDot({ tone: 'ok' });
    }
    const rows = [kit.row({ leading: h('span', { class: 'hs-tools-cu-dot' }, dot), title, subtitle, accessory: checkButton })];
    for (const item of model.computerUseChecks(cu.status)) {
      const ok = item.status === 'ok';
      const handle = kit.row({ kv: true, leading: h('span', { class: 'hs-tools-cu-dot', role: 'img', aria: { label: ok ? t('checkOk') : t('checkNotOk') } }, kit.statusDot({ tone: ok ? 'ok' : item.status === 'warn' ? 'warn' : 'danger' })), title: item.label, meta: item.message });
      handle.el.classList.add('hs-tools-check');
      rows.push(handle);
    }
    if (state === 'needs-grant' || (state === 'error' && cu.status?.can_grant)) {
      if (cu.granting) {
        rows.push(kit.row({ leading: h('span', { class: 'hs-tools-cu-dot' }, kit.spinner({ size: 12 })), title: t('cuGrantWaiting'), subtitle: t('cuGrantToastDetail') }));
      } else {
        const grantButton = kit.button({ label: t('cuGrant'), size: 'small', kind: 'primary', onClick: () => { void grant(); } });
        kit.disableForReadOnly(grantButton);
        if (!cu.status?.can_grant) grantButton.setDisabled(true, t('cuCantGrant'));
        rows.push(kit.row({ leading: 'shield', title: t('cuGrantRow'), subtitle: t('cuGrantRowText'), accessory: grantButton }));
      }
    } else if (state === 'missing') {
      rows.push(installRow(state));
    }
    const row = toolsetRow();
    let footer = t('cuFooter');
    if (row && !row.enabled) footer = `${t('cuToolsetOff', { agent })} ${footer}`;
    const group = kit.insetGroup({ title: t('cuTitle'), rows, footer });
    group.el.classList.add('hs-tools-wrap');
    computerHost.replaceChildren(group.el);
  }

  function render() {
    renderTerminal();
    renderComputer();
  }

  render();

  return {
    el,
    load,
    render,
    check,
    afterGrant,
    afterSetup,
    onScope() {
      resetTerminal();
      terminal.profile = env.profile();
      render();
    },
    onRows() { renderComputer(); },
    hide() {},
    /** Does a search hit the cards (so they stay visible while the list is filtered)? */
    matches(query) {
      const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) return false;
      const hay = [t('terminalTitle'), t('cuTitle'), 'terminal shell commands backend computer use helper accessibility screen',
        ...terminal.data.list.flatMap((row) => [row.label, row.name, row.description])].join(' ').toLowerCase();
      return words.every((word) => hay.includes(word));
    },
    reveal(section) {
      const target = section === 'terminal' ? terminalHost : computerHost;
      el.hidden = false;
      target.scrollIntoView?.({ block: 'start', behavior: document.documentElement.classList.contains('hs-reduced-motion') ? 'auto' : 'smooth' });
      target.classList.remove('is-flash');
      void target.offsetWidth;
      target.classList.add('is-flash');
    },
    errors() {
      const list = [];
      if (terminal.error) list.push(`terminal:${terminal.error.kind || 'error'}`);
      if (cu.error) list.push(`computer-use:${cu.error.kind || 'error'}`);
      return list;
    },
    debug() {
      return {
        terminal: { loaded: terminal.loaded, active: terminal.data.active, backends: terminal.data.list.map((row) => `${row.name}:${row.status}`) },
        computerUse: { checked: Boolean(cu.status), state: cu.status ? model.computerUseState(cu.status) : (cu.error ? 'error' : 'unknown'), checking: cu.checking, granting: cu.granting },
      };
    },
    unmount() {},
  };
}
