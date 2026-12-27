// Capiz › System: "Restart Hermes…" (DESIGN §6.12, product decision, BUILD-PLAN §1 rule 8).
// Built from kit.confirm + POST /api/gateway/restart + the wait in Web/lib/gateway-restart.mjs, the same way
// Connections › Messaging builds its own (pages/connections/messaging.mjs; not imported, per rule 8): the confirm
// lists the agents, chat apps, routines and the API server link; while chats run its button reads "Restart anyway" in
// the destructive tone. The restart itself restarts the shared Hermes process (every agent and chat app), so it is
// only ever sent after that confirm, never in the read-only test, and never automatically retried.

import { restartPlan, platformName } from './model.mjs';
import { actionOutcome } from '../../api.mjs';

/** Read /api/status for the agent in scope (null when Hermes doesn't answer). */
async function readStatus(env) {
  try { return await env.api.rest('/api/status', { profile: env.profile(), timeoutMs: 8000 }); } catch { return null; }
}

/** The confirm sheet. Resolves { ok, plan }. */
export async function confirmRestart(env, status = null) {
  const { kit, t, fmt } = env;
  const current = status || await readStatus(env);
  const plan = restartPlan(current, env.api.profiles());
  // w4check: /api/status?profile= lists only that agent's chat apps, but the restart stops every agent's (one shared
  // Hermes process). Read the other served agents' status too (Tier A) and name their apps with the agent.
  const scope = env.profile();
  const others = await Promise.all(plan.agents.filter((name) => name !== scope).map(async (name) => {
    try { return { name, plan: restartPlan(await env.api.rest('/api/status', { profile: name, timeoutMs: 6000 })) }; } catch { return { name, plan: null }; }
  }));
  const apps = plan.chatApps.map(platformName);
  for (const other of others) {
    if (!other.plan) continue;
    plan.busy = Math.max(plan.busy, other.plan.busy);
    for (const id of other.plan.chatApps) {
      if (id === 'api_server' && plan.chatApps.includes('api_server')) continue; // one API server for the whole gateway
      apps.push(t('restartChatAppOf', { app: platformName(id), agent: other.name }));
    }
  }
  const bullets = [];
  if (plan.busy) bullets.push(t('restartBusy', { count: plan.busy }));
  bullets.push(t('restartAgents', { list: fmt.list(plan.agents.length ? plan.agents : [scope]) }));
  bullets.push(apps.length ? t('restartChatApps', { list: fmt.list(apps) }) : t('restartNoChatApps'));
  bullets.push(t('restartRoutines'), t('restartHermex'), t('restartStudio'));
  const ok = await kit.confirm({
    title: t('restartTitle'),
    message: t('restartMessage'),
    bullets,
    confirmLabel: plan.busy ? t('restartAnyway') : t('restartConfirm'),
    tone: plan.busy ? 'destructive' : 'consequential',
  });
  return { ok, plan };
}

/**
 * The running gateway's boot id, read from the same unscoped /api/status the wait polls (rev-live-3: the scoped
 * status names the agent's own per-home sentinel, which for a multiplexed sibling is absent or stale).
 */
export async function gatewayBootId() {
  try {
    const [{ readGatewayBootId }, { studioListener }] = await Promise.all([
      import('../../../lib/gateway-restart.mjs'),
      import('../../../lib/gateway-native.mjs'),
    ]);
    return await readGatewayBootId({ baseUrl: studioListener() });
  } catch {
    return '';
  }
}

/** Wait for a new, running Hermes (new memory.boot_id); onStage('stopping' | 'starting'). */
export async function waitForReturn(beforeBootId, { onStage = () => {}, shouldStop = () => false } = {}) {
  const [{ waitForGatewayReturn }, { studioListener }] = await Promise.all([
    import('../../../lib/gateway-restart.mjs'),
    import('../../../lib/gateway-native.mjs'),
  ]);
  return waitForGatewayReturn({ baseUrl: studioListener(), beforeBootId, shouldStop, onProgress: ({ stage }) => onStage(stage) });
}

/**
 * Restart Hermes behind the confirm, then follow it in an Activity sheet. Resolves { ok, cancelled }.
 * While it runs env.setRestarting(true) lets the Overview show "Restarting…" and the header Activity chip track it.
 */
export async function restartHermes(env, { status = null } = {}) {
  const { kit, api, t } = env;
  if (api.readOnly) return { ok: false, cancelled: true };
  if (env.isRestarting()) { env.openRestartActivity?.(); return { ok: false, cancelled: true }; }
  const { ok, plan } = await confirmRestart(env, status);
  if (!ok) return { ok: false, cancelled: true };
  let hidden = false;
  let finished = false;
  const act = kit.activity({
    title: t('restartActivity'),
    phases: [{ afterMs: 0, text: t('restartStopping') }],
    log: true,
    onHide: () => { hidden = true; if (!finished) kit.toast({ kind: 'info', title: t('restartHidden') }); },
  });
  env.setRestarting(true, { reopen: () => kit.toast({ kind: 'info', title: t('restartHidden') }) });
  const profile = env.profile();
  const before = await gatewayBootId();
  try {
    await api.rest('/api/gateway/restart', { method: 'POST', profile, timeoutMs: 20_000 });
  } catch (error) {
    finished = true;
    env.setRestarting(false);
    act.fail(error);
    if (hidden) kit.toast({ kind: 'error', title: t('restartFailed'), detail: error?.fullMessage ?? error?.message ?? '' });
    return { ok: false, cancelled: false };
  }
  // Follow the action log while waiting (it answers with gaps while Hermes is down); a failed restart command ends
  // the wait early with its last lines.
  let failure = null;
  let stopPolling = false;
  const poll = (async () => {
    for (let i = 0; i < 150 && !stopPolling; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      if (stopPolling) break;
      try {
        const payload = await api.rest('/api/actions/gateway-restart/status', { profile, query: { lines: 60 }, timeoutMs: 6000 });
        const outcome = actionOutcome(payload, 'gateway-restart');
        if (outcome.lines.length) act.replaceLines(outcome.lines);
        if (outcome.status === 'failed') { failure = outcome; break; }
      } catch { /* expected while Hermes restarts */ }
    }
  })();
  const result = await waitForReturn(before, {
    onStage: (stage) => act.setPhase(stage === 'starting' ? t('restartStarting') : t('restartStopping')),
    shouldStop: () => Boolean(failure),
  });
  stopPolling = true;
  await poll.catch(() => {});
  finished = true;
  env.setRestarting(false);
  if (result?.ok && !failure) {
    act.done({ ok: true, title: t('restartDone'), detail: t('restartDoneText') });
    kit.toast({ kind: 'success', title: t('restartToast') });
    env.afterRestart?.();
    return { ok: true, cancelled: false };
  }
  if (failure) {
    const detail = failure.lines.filter((line) => line.trim()).slice(-1)[0] || t('restartFailedText');
    act.done({ ok: false, title: t('restartFailed'), detail });
    if (hidden) kit.toast({ kind: 'error', title: t('restartFailed'), detail });
  } else {
    act.done({ ok: false, title: t('restartTimeout'), detail: t('restartTimeoutText') });
    if (hidden) kit.toast({ kind: 'warning', title: t('restartTimeout') });
  }
  env.afterRestart?.();
  return { ok: false, cancelled: false };
}
