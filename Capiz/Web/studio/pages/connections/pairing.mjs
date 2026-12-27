// Capiz: Connections › Pairing (DESIGN §6.2, connections.md §5). People who message a bot without access
// wait here; approving adds them to the bot's approved list (and its allowlist), revoking takes them off again.
//
// GET /api/pairing?profile= is a read that writes (it takes the pairing store's file lock, creating
// <home>/pairing/.lock, and prunes expired codes; BUILD-PLAN §8.3), so in the read-only test this tab and the
// Connections badge send nothing and show the read-only card instead. Approve and revoke send `profile` in the body
// (the same name as the query) so the ticket and the body agree.
//
// Pure helpers (normalisePairing, approveOptimistic, revokeOptimistic, pendingTotal) are node-tested.

// ---------------------------------------------------------------------------------------------------------------
// Pure

/** The /api/pairing answer as rows the page uses. Codes are never sent by Hermes; approval is by request id. */
export function normalisePairing(payload) {
  const pending = (Array.isArray(payload?.pending) ? payload.pending : []).map((row) => ({
    platform: String(row?.platform || ''),
    requestId: String(row?.request_id || ''),
    userId: String(row?.user_id ?? ''),
    userName: String(row?.user_name || ''),
    ageMinutes: Number.isFinite(Number(row?.age_minutes)) ? Number(row.age_minutes) : null,
    legacy: !row?.request_id,
  }));
  const approved = (Array.isArray(payload?.approved) ? payload.approved : []).map((row) => ({
    platform: String(row?.platform || ''),
    userId: String(row?.user_id ?? ''),
    userName: String(row?.user_name || ''),
    approvedAt: row?.approved_at ?? null,
  }));
  return { pending, approved };
}

const samePending = (a, b) => a.platform === b.platform && a.requestId === b.requestId && a.userId === b.userId;
const sameUser = (a, b) => a.platform === b.platform && a.userId === b.userId;

/**
 * Move a request to the approved list at once. Returns { state, undo(current) } where undo puts the request back
 * into whatever the state is by then (a refresh may have landed meanwhile) and drops the optimistic approved row.
 */
export function approveOptimistic(state, request, now = Date.now() / 1000) {
  const row = { platform: request.platform, userId: request.userId, userName: request.userName, approvedAt: now, optimistic: true };
  const next = {
    pending: state.pending.filter((item) => !samePending(item, request)),
    approved: [row, ...state.approved.filter((item) => !sameUser(item, request))],
  };
  const undo = (current) => ({
    pending: current.pending.some((item) => samePending(item, request)) ? current.pending : [request, ...current.pending],
    approved: current.approved.filter((item) => !(item.optimistic && sameUser(item, request))),
  });
  return { state: next, undo };
}

/** Confirm an optimistic approval (the row stays; it is no longer marked optimistic). */
export function settleApprove(state, request) {
  return { ...state, approved: state.approved.map((item) => (item.optimistic && sameUser(item, request) ? { ...item, optimistic: false } : item)) };
}

/** Take a user off the approved list at once; undo restores them (at their old place) unless already back. */
export function revokeOptimistic(state, user) {
  const index = state.approved.findIndex((item) => sameUser(item, user));
  const removed = index >= 0 ? state.approved[index] : null;
  const next = { pending: state.pending.filter((item) => !sameUser(item, user)), approved: state.approved.filter((item) => !sameUser(item, user)) };
  const undo = (current) => {
    if (!removed || current.approved.some((item) => sameUser(item, user))) return current;
    const approved = [...current.approved];
    approved.splice(Math.min(index, approved.length), 0, removed);
    return { ...current, approved };
  };
  return { state: next, undo };
}

/** Pending requests summed over agents for the badge (null when nothing could be read). */
export async function pendingTotal(api, profiles, { signal } = {}) {
  const names = Array.isArray(profiles) && profiles.length ? profiles : [api.scope.get()];
  const results = await Promise.allSettled(names.map((profile) => api.rest('/api/pairing', { profile, signal })));
  if (results.some((r) => r.status === 'rejected' && (r.reason?.name === 'AbortError' || r.reason?.kind === 'aborted'))) {
    throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  }
  const ok = results.filter((r) => r.status === 'fulfilled');
  if (!ok.length) return null;
  return ok.reduce((sum, r) => sum + (Array.isArray(r.value?.pending) ? r.value.pending.length : 0), 0);
}

/** A platform id as a person reads it (the card name when known). */
export function platformName(id, names = null) {
  const key = String(id || '');
  if (names && typeof names.get === 'function' && names.get(key)) return names.get(key);
  if (names && typeof names === 'object' && !names.get && names[key]) return names[key];
  return key.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

// ---------------------------------------------------------------------------------------------------------------
// UI

/** The read-only card for this tab (never loaded in the read-only test). */
export function pairingReadOnlyNode(ctx) {
  const node = ctx.kit.readOnlyState({ what: 'write' });
  const text = node.querySelector('p');
  if (text) text.textContent = ctx.t('pairingReadOnly');
  return node;
}

/**
 * The pending + approved groups with Approve / Revoke… for one agent. Used by the tab and (filtered to one platform)
 * by the chat-app sheet. Returns { el, load(), state(), destroy() }.
 */
export function pairingList(ctx, { platform = null, onChange = null, names = null, compact = false } = {}) {
  const { kit, api, t, fmt } = ctx;
  const h = kit.h;
  const el = h('div', { class: ['hs-conn-pairing', compact && 'is-compact'] });
  let model = null;
  let error = null;
  const agent = () => ctx.scope.get();
  const pName = (id) => platformName(id, names?.());

  const filtered = () => {
    if (!model) return { pending: [], approved: [] };
    if (!platform) return model;
    return { pending: model.pending.filter((row) => row.platform === platform), approved: model.approved.filter((row) => row.platform === platform) };
  };

  function render() {
    if (error && !model) {
      el.replaceChildren(kit.errorState({ error, onRetry: () => load() }));
      return;
    }
    if (!model) {
      el.replaceChildren(kit.skeleton({ kind: 'rows', count: compact ? 2 : 4 }));
      return;
    }
    const view = filtered();
    if (!compact && !view.pending.length && !view.approved.length) {
      el.replaceChildren(kit.emptyState({ icon: 'person', title: t('pairingEmptyTitle'), message: t('pairingEmptyText') }));
      return;
    }
    const pendingRows = view.pending.map((row) => {
      const approve = kit.button({ label: t('approve'), kind: 'primary', size: 'small', onClick: () => approveRequest(row, approve) });
      if (ctx.readOnly) kit.disableForReadOnly(approve);
      else if (row.legacy) approve.setDisabled(true, t('legacyTip'));
      const age = row.ageMinutes === null ? '' : fmt.duration(row.ageMinutes * 60);
      return kit.row({
        id: `${row.platform}:${row.requestId || row.userId}`,
        leading: kit.monogram(row.userName || row.userId, { size: 24, shape: 'circle' }),
        title: row.userName || row.userId,
        subtitle: t('pairingWaiting', { platform: pName(row.platform), id: row.userId, time: age }),
        accessory: approve,
      });
    });
    const approvedRows = view.approved.map((row) => {
      const revoke = kit.button({ label: t('revoke'), kind: 'destructive', size: 'small', onClick: () => revokeUser(row) });
      if (ctx.readOnly) kit.disableForReadOnly(revoke);
      const date = row.approvedAt ? fmt.dateTime(row.approvedAt, { style: 'date' }) : '';
      return kit.row({
        id: `${row.platform}:${row.userId}`,
        leading: kit.monogram(row.userName || row.userId, { size: 24, shape: 'circle' }),
        title: row.userName || row.userId,
        subtitle: t('pairingApprovedOn', { platform: pName(row.platform), id: row.userId, date }),
        accessory: revoke,
      });
    });
    const pendingGroup = kit.insetGroup({ title: t('pairingPending'), count: view.pending.length, footer: compact ? '' : t('pairingFooter'),
      rows: pendingRows.length ? pendingRows : [kit.row({ title: h('span', { class: 'hs-conn-none-inline', text: t('pendingNone') }) })] });
    const approvedGroup = kit.insetGroup({ title: t('pairingApproved'), count: view.approved.length,
      rows: approvedRows.length ? approvedRows : [kit.row({ title: h('span', { class: 'hs-conn-none-inline', text: t('approvedNone') }) })] });
    el.replaceChildren(pendingGroup.el, approvedGroup.el);
  }

  let inflight = null;
  function load() {
    if (ctx.readOnly) { el.replaceChildren(pairingReadOnlyNode(ctx)); return Promise.resolve(null); }
    if (inflight) return inflight; // callers share one read
    inflight = loadNow().finally(() => { inflight = null; });
    return inflight;
  }

  async function loadNow() {
    if (!model) render();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        model = normalisePairing(await api.rest('/api/pairing', { profile: agent(), signal: ctx.signal }));
        error = null;
        break;
      } catch (err) {
        if (err?.name === 'AbortError' || err?.kind === 'aborted') {
          // ctx.signal is renewed on a show after a hide: a read cut off that way runs once more; by a hide, it stops.
          if (!ctx.signal.aborted && attempt === 0) continue;
          return model;
        }
        error = err;
        break;
      }
    }
    render();
    onChange?.(model);
    return model;
  }

  async function approveRequest(row, button) {
    if (!model || ctx.readOnly || row.legacy) return;
    const { state: next, undo } = approveOptimistic(model, row);
    model = next;
    render();
    onChange?.(model);
    try {
      await api.rest('/api/pairing/approve', { method: 'POST', profile: agent(), body: { platform: row.platform, request_id: row.requestId, profile: agent() } });
      model = settleApprove(model, row);
      kit.toast({ kind: 'success', title: t('approvedToast', { name: row.userName || row.userId, agent: agent() }) });
    } catch (err) {
      model = undo(model);
      if (err?.kind === 'not_found') kit.toast({ kind: 'warning', title: t('expiredToast'), detail: err.message });
      else if (err?.status === 429) kit.toast({ kind: 'error', title: t('lockoutToast', { platform: pName(row.platform) }), detail: err.message });
      else kit.toast({ kind: 'error', title: kit.errorTitle(err), detail: err?.message || '' });
      void button;
    }
    render();
    onChange?.(model);
    void load();
  }

  async function revokeUser(row) {
    if (!model || ctx.readOnly) return;
    const name = row.userName || row.userId;
    const ok = await kit.confirm({
      title: t('revokeTitle', { name }),
      message: t('revokeMessage', { name, agent: agent(), platform: pName(row.platform) }),
      bullets: [t('revokeBullet')],
      confirmLabel: t('revokeConfirm'),
    });
    if (!ok) return;
    const { state: next, undo } = revokeOptimistic(model, row);
    model = next;
    render();
    try {
      await api.rest('/api/pairing/revoke', { method: 'POST', profile: agent(), body: { platform: row.platform, user_id: row.userId, profile: agent() } });
      kit.toast({ kind: 'success', title: t('revokedToast', { name, agent: agent() }) });
    } catch (err) {
      model = undo(model);
      kit.toast({ kind: 'error', title: kit.errorTitle(err), detail: err?.message || '' });
    }
    render();
    onChange?.(model);
    void load();
  }

  return {
    el,
    load,
    state: () => model,
    error: () => error,
    reset() { model = null; error = null; },
  };
}

export async function mountPairing(root, ctx) {
  const { kit, t, fmt } = ctx;
  const frame = ctx.frame;
  const state = { visible: false, loaded: false, stale: false, readOnlySkipped: [] };
  let resolveReady;
  let ready = new Promise((resolve) => { resolveReady = resolve; });
  const names = () => ctx.host?.platformNames?.() || null;
  const list = pairingList(ctx, { names, onChange: (model) => update(model) });
  root.append(list.el);

  function update(model) {
    const pending = model?.pending?.length ?? null;
    frame.setTabCount('pairing', pending ? pending : null);
    if (state.visible && model) frame.setSubtitle(t('pairingSubtitle', { count: pending, approved: fmt.num(model.approved.length) }));
    void ctx.host?.refreshBadge?.();
  }

  async function load() {
    state.stale = false;
    if (ctx.readOnly) {
      state.readOnlySkipped = ['GET /api/pairing'];
      list.el.replaceChildren(pairingReadOnlyNode(ctx));
    } else {
      await list.load();
      if (!list.state() && !list.error()) state.stale = true; // aborted: the next show loads again
      else frame.setFreshness(new Date());
    }
    state.loaded = true;
    resolveReady?.();
  }

  ctx.events.on('pairing.changed', () => {
    if (ctx.readOnly) return;
    if (state.visible) void list.load(); else state.stale = true;
  });
  const offScope = ctx.scope.onChange(() => { list.reset(); if (state.visible) void load(); else state.stale = true; });

  return {
    async show() {
      state.visible = true;
      frame.setToolbar([]);
      frame.setPrimary(null);
      frame.setSubtitle(t('subtitle'));
      if (list.state()) update(list.state());
      if (!state.loaded || state.stale || (!list.state() && !ctx.readOnly)) {
        ready = new Promise((resolve) => { resolveReady = resolve; });
        await load();
      } else if (!ctx.readOnly) {
        void list.load();
      }
    },
    hide() { state.visible = false; },
    async refresh() { await load(); },
    get ready() { return ready; },
    debugState() {
      const model = list.state();
      return { tab: 'pairing', loaded: state.loaded, counts: { pending: model?.pending.length ?? null, approved: model?.approved.length ?? null }, errors: list.error() ? [list.error().kind] : [], readOnlySkipped: state.readOnlySkipped };
    },
    unmount() { offScope(); list.el.remove(); },
  };
}
