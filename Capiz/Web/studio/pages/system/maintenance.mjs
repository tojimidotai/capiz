// Capiz › System › Maintenance (DESIGN §6.15, research §1.4, §5). Reads (Tier A, safe in the read-only test):
//   GET /api/actions/{doctor,security-audit,backup,checkpoints-prune}/status?lines=40&profile=   last results
//   GET /api/ops/checkpoints?profile=                                                         file snapshot storage
//   native backups.list {profile}   read-only listing of <agent home>/backups/hermes-backup-*.zip (+ Capiz's record)
// Writes (never in the read-only test; each spawns a Hermes command and is followed in an Activity sheet that polls
// /api/actions/<name>/status every 1.2 s, ≤ 240 polls, lines=200, cut at the last "=== <name> started" header):
//   POST /api/ops/doctor | /api/ops/security-audit   (no confirm; the row says what goes over the network)
//   POST /api/ops/backup {} (never `output`)          behind a confirm: the zip holds secrets
//   POST /api/ops/checkpoints/prune                   behind a confirm
// Save a copy: native gateway.download of GET /api/ops/backup/download?archive= (streams to a save panel, 0600);
// without that op, hermes.download's fetch + dialog.saveFile fallback (≤ 16 MB) or Reveal in Finder only.
// Hermes keeps one slot per action name across agents, so every Run button is off while any action runs.
// Not here on purpose: debug report upload (product decision) and restore (stays in the CLI; the page shows how).

import { isAbort } from '../../api.mjs';
import { IS_CAPIZ } from '../../../lib/studio-native.mjs';
import { MAINTENANCE_ACTIONS, actionState, outcomeState, outcomeKey, failureSummary, backupPathFromLines, mergeBackups, recordBackup, restoreCommand, baseName } from './model.mjs';

const ACTION_POST = { doctor: '/api/ops/doctor', 'security-audit': '/api/ops/security-audit', backup: '/api/ops/backup', 'checkpoints-prune': '/api/ops/checkpoints/prune' };
const ACTION_TITLE = { doctor: 'actDoctor', 'security-audit': 'actAudit', backup: 'actBackup', 'checkpoints-prune': 'actPrune' };

export async function mountMaintenance(root, env) {
  const { kit, t, fmt, api } = env;
  const h = kit.h;
  const state = {
    actions: {},          // name → actionState()
    checkpoints: null,
    checkpointsError: null,
    backups: [],
    backupsSource: '',    // 'native' | 'record'
    backupsError: null,
    running: null,        // { name, profile, sheet, lines, hidden }
    loaded: false,
    visible: false,
    profile: '',
    token: 0,
    at: 0,
    errors: [],
    lastSave: null,
  };
  let resolveReady;
  let ready = new Promise((resolve) => { resolveReady = resolve; });
  const markReady = () => resolveReady?.();

  const body = h('div', { class: 'hs-sys-maint' });
  root.append(body);
  body.append(kit.skeleton({ kind: 'group', count: 3 }));

  const statusValue = () => env.status.peek()?.value || null;
  const toolingOff = () => statusValue()?.config_file_tooling === false;
  const recordKey = () => `backups.${env.profile()}`;

  // ---------- reads ----------
  async function load({ quiet = false } = {}) {
    const token = ++state.token;
    const profile = env.profile();
    if (state.profile !== profile) {
      state.profile = profile;
      state.loaded = false; state.actions = {}; state.backups = []; state.checkpoints = null;
      if (!quiet) body.replaceChildren(kit.skeleton({ kind: 'group', count: 3 }));
    }
    if (state.visible && state.loaded) env.frame.setFreshness('updating');
    const signal = env.signal();
    const reads = MAINTENANCE_ACTIONS.map((name) => api.rest(`/api/actions/${encodeURIComponent(name)}/status`, { profile, query: { lines: 40 }, signal, timeoutMs: 10_000 }));
    const [statusR, checkpointsR, backupsR, recordR, ...actionR] = await Promise.allSettled([
      env.status.get(),
      api.rest('/api/ops/checkpoints', { profile, signal, timeoutMs: 15_000 }),
      listBackups(profile),
      env.store.get(recordKey(), []),
      ...reads,
    ]);
    if (token !== state.token) return;
    if ([checkpointsR, ...actionR].some((r) => r.status === 'rejected' && isAbort(r.reason))) { markReady(); return; }
    void statusR;
    state.errors = [];
    MAINTENANCE_ACTIONS.forEach((name, index) => {
      const result = actionR[index];
      if (result.status === 'fulfilled') state.actions[name] = actionState(result.value, name);
      else {
        state.actions[name] = { state: result.reason?.kind === 'not_found' || result.reason?.kind === 'unknown_method' ? 'unsupported' : 'error', lines: [], error: result.reason };
        state.errors.push(result.reason?.kind || 'error');
      }
    });
    state.checkpoints = checkpointsR.status === 'fulfilled' ? checkpointsR.value : null;
    state.checkpointsError = checkpointsR.status === 'rejected' ? checkpointsR.reason : null;
    const record = recordR.status === 'fulfilled' && Array.isArray(recordR.value) ? recordR.value : [];
    if (backupsR.status === 'fulfilled' && backupsR.value) {
      state.backups = mergeBackups(backupsR.value.items, record);
      state.backupsSource = backupsR.value.source;
      state.backupsError = null;
    } else {
      state.backups = mergeBackups([], record);
      state.backupsSource = 'record';
      state.backupsError = backupsR.status === 'rejected' ? backupsR.reason : null;
    }
    state.loaded = true;
    state.at = Date.now();
    render();
    if (state.visible) env.frame.setFreshness(new Date());
    markReady();
    // An action started elsewhere (another window, the CLI dashboard) is still running: follow it.
    const runningName = MAINTENANCE_ACTIONS.find((name) => state.actions[name]?.state === 'running');
    if (runningName && !state.running && !api.readOnly) void follow(runningName, { attach: true });
  }

  /** backups.list (native, read-only) → { items, source:'native' }, or null when the op is missing. */
  async function listBackups(profile) {
    if (!IS_CAPIZ) return null;
    try {
      const result = await env.native('backups.list', { profile });
      if (result && result.ok === false) throw Object.assign(new Error(String(result.error || 'backups.list failed')), { kind: 'server' });
      return { items: Array.isArray(result?.items) ? result.items : [], source: 'native', directory: result?.directory || '' };
    } catch (error) {
      if (/Unknown bridge op/i.test(String(error?.message || ''))) return null;
      throw error;
    }
  }

  // ---------- actions ----------
  const anyRunning = () => Boolean(state.running) || MAINTENANCE_ACTIONS.some((name) => state.actions[name]?.state === 'running');

  async function start(name) {
    if (api.readOnly || anyRunning()) return;
    if (name === 'backup') {
      const ok = await kit.confirm({
        title: t('backupConfirmTitle'),
        message: t('backupConfirmMessage'),
        bullets: [t('backupConfirmSecrets'), t('backupConfirmWhere', { agent: env.profile() }), t('backupConfirmTime')],
        confirmLabel: t('backupConfirmLabel'),
        tone: 'consequential',
      });
      if (!ok) return;
    } else if (name === 'checkpoints-prune') {
      const ok = await kit.confirm({
        title: t('pruneConfirmTitle'),
        message: t('pruneConfirmMessage'),
        bullets: [t('pruneConfirmOld'), t('pruneConfirmUndo'), env.c('cantBeUndone')],
        confirmLabel: t('pruneConfirmLabel'),
        tone: 'destructive',
      });
      if (!ok) return;
    }
    const profile = env.profile();
    state.running = { name, profile, hidden: false, sheet: null, lines: [] };
    render();
    const sheet = openSheet(name);
    try {
      const options = { method: 'POST', profile, timeoutMs: 20_000 };
      if (name === 'backup') options.body = {};
      const answer = await api.rest(ACTION_POST[name], options);
      if (name === 'backup' && answer?.archive) state.running.archive = String(answer.archive);
    } catch (error) {
      const refusedTooling = error?.status === 409 && /config|tooling/i.test(String(error?.fullMessage ?? error?.message ?? ''));
      const shown = refusedTooling ? Object.assign(new Error(t('toolingOffText')), { kind: 'refused' }) : error;
      sheet.fail(shown);
      if (state.running?.hidden) kit.toast({ kind: 'error', title: t(`${ACTION_TITLE[name]}Failed`), detail: shown?.message || '' });
      state.running = null;
      env.activity.clear('maint');
      render();
      return;
    }
    await follow(name, { sheet });
  }

  function openSheet(name) {
    const run = state.running;
    const sheet = kit.activity({
      title: t(ACTION_TITLE[name]),
      phases: [{ afterMs: 0, text: t(`${ACTION_TITLE[name]}Phase`) }],
      log: true,
      onHide: () => {
        if (!run || state.running !== run) return;
        run.hidden = true;
        env.activity.set('maint', t(`${ACTION_TITLE[name]}Chip`), () => reopen());
      },
    });
    if (run) run.sheet = sheet;
    return sheet;
  }

  function reopen() {
    const run = state.running;
    if (!run) return;
    run.hidden = false;
    env.activity.clear('maint');
    const sheet = openSheet(run.name);
    sheet.replaceLines(run.lines);
  }

  async function follow(name, { sheet = null, attach = false } = {}) {
    if (attach) {
      state.running = { name, profile: env.profile(), hidden: true, sheet: null, lines: state.actions[name]?.lines || [] };
      env.activity.set('maint', t(`${ACTION_TITLE[name]}Chip`), () => reopen());
      render();
    }
    const run = state.running;
    if (!run) return;
    let result;
    try {
      result = await api.pollAction(name, {
        profile: run.profile,
        lines: 200,
        intervalMs: 1200,
        maxPolls: 240,
        onUpdate: (outcome) => {
          run.lines = outcome.lines;
          run.sheet?.replaceLines(outcome.lines);
        },
      });
    } catch (error) {
      result = { status: 'error', error, lines: run.lines };
    }
    const lines = result.lines || run.lines || [];
    const rowState = result.status === 'error' ? 'failed' : outcomeState(name, result.status, result.exitCode);
    state.actions[name] = { state: rowState, exitCode: result.exitCode ?? null, lines, startedAt: state.actions[name]?.startedAt || Date.now() };
    const title = t(outcomeKey(name, rowState));
    const ok = rowState === 'passed';
    const detail = ok ? doneDetail(name, run, lines) : (rowState === 'timeout' ? env.c('stillWorking') : (failureSummary(lines) || t('actionNoDetail')));
    const actions = [];
    if (name === 'backup' && ok) {
      const path = run.archive || backupPathFromLines(lines);
      if (path) {
        const record = recordBackup(await env.store.get(recordKey(), []).catch(() => []), { path, created: Date.now(), profile: run.profile });
        await env.store.set(recordKey(), record).catch(() => {});
        actions.push({ label: t('saveCopy'), kind: 'secondary', onClick: (handle) => { handle.close('done'); void saveCopy({ path, name: baseName(path) }); } });
      }
    }
    if (run.sheet && !run.hidden) {
      if (result.status === 'error') run.sheet.fail(result.error);
      else run.sheet.done({ ok, title, detail, actions }); // the kit shows the log's end under a failure
    } else {
      kit.toast({ kind: ok ? 'success' : rowState === 'issues' ? 'warning' : rowState === 'timeout' ? 'info' : 'error', title, detail: ok ? detail : '', action: { label: t('showReport'), onClick: () => showReport(name) } });
    }
    state.running = null;
    env.activity.clear('maint');
    void load({ quiet: true });
  }

  function doneDetail(name, run, lines) {
    if (name === 'backup') return t('backupDoneText', { name: baseName(run.archive || backupPathFromLines(lines)) || t('backupFile') });
    if (name === 'doctor') return t('doctorDoneText');
    if (name === 'security-audit') return t('auditDoneText');
    return t('pruneDoneText');
  }

  function showReport(name) {
    const info = state.actions[name] || {};
    const lines = info.lines && info.lines.length ? info.lines : [t('reportEmpty')];
    const viewer = kit.monoViewer({ lines, wrap: true, levels: true, maxLines: 400 });
    const when = info.startedAt ? fmt.dateTime(info.startedAt) : '';
    kit.sheet({
      title: t(`${ACTION_TITLE[name]}Report`),
      subtitle: [t(outcomeKey(name, info.state || 'unknown')), when].filter(Boolean).join(' · '),
      body: viewer.el,
      size: 'large',
      actions: [{ id: 'done', label: env.c('done'), kind: 'primary', isDefault: true }],
    });
  }

  // ---------- backups ----------
  async function saveCopy(item) {
    if (api.readOnly) return;
    const profile = env.profile();
    try {
      // hermes.download throws a HermesError when the native download fails, so a failure is told apart from a
      // cancelled save panel ({saved:false}).
      const result = await api.download('/api/ops/backup/download', { query: { archive: item.path }, profile, suggestedName: item.name });
      state.lastSave = result?.saved ? { path: String(result.path || ''), at: Date.now() } : { cancelled: true, at: Date.now() };
      if (result?.saved) kit.toast({ kind: 'success', title: t('savedCopy'), detail: baseName(result.path) || item.name });
    } catch (error) {
      state.lastSave = { error: error?.kind || 'error', at: Date.now() };
      const tooLarge = error?.code === 'too_large';
      kit.toast({ kind: 'error', title: t('saveFailed'), detail: tooLarge ? t('saveTooLarge') : String(error?.fullMessage ?? error?.message ?? '').split('\n')[0].slice(0, 200) });
    }
  }

  async function revealBackup(item) {
    try {
      const ok = await env.native('shell.reveal', { path: item.path });
      if (ok === false) throw new Error('missing');
    } catch {
      kit.toast({ kind: 'warning', title: t('backupMissing') });
    }
  }

  async function copyText(text) {
    try {
      if (IS_CAPIZ) await env.native('clipboard.writeText', { text });
      else await globalThis.navigator?.clipboard?.writeText(text);
      kit.toast({ kind: 'success', title: env.c('copied'), duration: 1800 });
    } catch (error) {
      kit.toast({ kind: 'error', title: t('copyFailed'), detail: String(error?.message || '') });
    }
  }

  // ---------- rendering ----------
  function resultMeta(name) {
    const info = state.actions[name];
    if (!info) return '';
    if (state.running?.name === name) return t(outcomeKey(name, 'running'));
    if (info.state === 'unsupported') return t('actionUnsupported');
    if (info.state === 'error') return kit.errorTitle(info.error);
    const label = t(outcomeKey(name, info.state));
    if (info.startedAt && !['never', 'running', 'unknown'].includes(info.state)) return t('resultWhen', { result: label, time: fmt.relTime(info.startedAt, { style: 'short' }) });
    return label;
  }

  function resultTone(name) {
    const value = state.running?.name === name ? 'running' : state.actions[name]?.state;
    return { passed: 'ok', issues: 'warn', failed: 'danger', busy: 'warn', running: 'accent', timeout: 'warn' }[value] || 'neutral';
  }

  function runButton(name, label) {
    const button = kit.button({ label, size: 'small', onClick: () => { void start(name); } });
    if (api.readOnly) kit.disableForReadOnly(button);
    else if (state.running?.name === name) button.set({ busy: true, disabled: true, disabledReason: t(outcomeKey(name, 'running')) });
    else if (anyRunning()) button.setDisabled(true, t('oneAtATime'));
    else if (state.actions[name]?.state === 'unsupported') button.setDisabled(true, t('actionUnsupported'));
    return button;
  }

  function actionRow({ name, icon, title, subtitle, label, extraDisabled = '' }) {
    const button = runButton(name, label);
    if (extraDisabled && !button.disabled) button.setDisabled(true, extraDisabled);
    const info = state.actions[name] || {};
    const hasReport = (info.lines || []).some((line) => String(line).trim());
    const meta = h('span', { class: ['hs-sys-result', `is-${resultTone(name)}`] }, h('span', { class: 'hs-sys-result-dot', attrs: { 'aria-hidden': 'true' } }), h('span', { text: resultMeta(name) }));
    return kit.row({
      id: name,
      leading: icon,
      title,
      subtitle,
      meta,
      accessory: button,
      onOpen: hasReport ? () => showReport(name) : null,
      ariaLabel: hasReport ? t('openReportAria', { title }) : '',
      wrap: true, // the effect line (network tests, data sent to api.osv.dev) is never cut off (DESIGN §6.15)
    });
  }

  function diagnosticsGroup() {
    return kit.insetGroup({
      title: t('groupDiagnostics'),
      rows: [
        actionRow({ name: 'doctor', icon: 'shield', title: t('doctorTitle'), subtitle: t('doctorText'), label: t('run') }),
        actionRow({ name: 'security-audit', icon: 'seal', title: t('auditTitle'), subtitle: t('auditText'), label: t('run') }),
      ],
      footer: t('diagnosticsFoot'),
    }).el;
  }

  function backupRow(item) {
    const meta = [item.size !== null ? fmt.bytes(item.size) : '', item.modified ? fmt.relTime(item.modified) : ''].filter(Boolean).join(' · ');
    const reveal = kit.button({ label: t('revealInFinder'), size: 'small', icon: 'reveal', onClick: () => { void revealBackup(item); } });
    if (!IS_CAPIZ) reveal.setDisabled(true, t('macOnly'));
    else if (api.readOnly) reveal.setDisabled(true, kit.readOnlyReason());   // recheck3-4: backups live in the Hermes home
    const save = kit.button({ label: t('saveCopy'), size: 'small', icon: 'download', onClick: (event, handle) => { handle.setBusy(true); void saveCopy(item).finally(() => handle.setBusy(false)); } });
    if (api.readOnly) kit.disableForReadOnly(save);
    return kit.row({
      id: item.path,
      leading: 'archive',
      title: h('span', { class: 'hs-sys-mono', text: item.name }),
      subtitle: meta || (item.listed ? '' : t('backupRecorded')),
      accessory: h('span', { class: 'hs-sys-row-buttons' }, reveal.el, save.el),
      menu: () => [
        { id: 'reveal', title: t('revealInFinder'), enabled: IS_CAPIZ && !api.readOnly, onSelect: () => revealBackup(item) },
        { id: 'copy-path', title: t('copyPath'), onSelect: () => copyText(item.path) },
        { id: 'copy-restore', title: t('copyRestore'), onSelect: () => copyText(restoreCommand(item.path)) },
      ],
    });
  }

  function backupsGroup() {
    const create = runButton('backup', t('createBackup'));
    if (!api.readOnly && toolingOff()) create.setDisabled(true, t('toolingOff'));
    const backupInfo = state.actions.backup || {};
    const showMeta = state.running?.name === 'backup' || (backupInfo.state && backupInfo.state !== 'never');
    const meta = showMeta ? h('span', { class: ['hs-sys-result', `is-${resultTone('backup')}`] }, h('span', { class: 'hs-sys-result-dot', attrs: { 'aria-hidden': 'true' } }), h('span', { text: resultMeta('backup') })) : '';
    const rows = [kit.row({ id: 'create', leading: 'plus', title: t('createTitle'), subtitle: toolingOff() ? t('toolingOffText') : t('createText'), meta, accessory: create, onOpen: (backupInfo.lines || []).some((l) => String(l).trim()) ? () => showReport('backup') : null, wrap: true })];
    if (state.backups.length) rows.push(...state.backups.slice(0, 12).map(backupRow));
    else rows.push(kit.row({ id: 'none', leading: 'archive', title: t('noBackups'), subtitle: t('noBackupsText') }));
    const group = kit.insetGroup({ title: t('groupBackups'), count: state.backups.length || null, rows, footer: state.backupsError ? t('backupsListFailed') : (state.backupsSource === 'record' ? t('backupsRecordOnly') : t('backupsFoot')) });
    return group.el;
  }

  function restoreCallout() {
    const newest = state.backups[0];
    const command = restoreCommand(newest?.path || '');
    const copy = kit.button({ label: t('copyCommand'), size: 'small', icon: 'copy', onClick: () => { void copyText(command); } });
    return h('section', { class: 'hs-sys-restore' },
      h('div', { class: 'hs-sys-restore-head' }, kit.icon('info', { size: 15 }), h('strong', { text: t('restoreTitle') })),
      h('p', { text: t('restoreText') }),
      h('div', { class: 'hs-sys-restore-cmd' }, h('code', { class: 'hs-sys-mono', text: command }), copy.el),
      h('p', { class: 'hs-sys-restore-note', text: t('restoreNote') }));
  }

  function storageGroup() {
    const cp = state.checkpoints;
    const count = Array.isArray(cp?.sessions) ? cp.sessions.length : 0;
    const total = Number(cp?.total_bytes) || 0;
    const prune = runButton('checkpoints-prune', t('prune'));
    if (!api.readOnly && cp && !count) prune.setDisabled(true, t('nothingToPrune'));
    const subtitle = state.checkpointsError ? kit.errorTitle(state.checkpointsError) : t('snapshotsText');
    const meta = state.checkpointsError ? '' : (count ? t('snapshotsValue', { count, size: fmt.bytes(total) }) : t('snapshotsNone'));
    return kit.insetGroup({ title: t('groupStorage'), rows: [kit.row({ id: 'snapshots', leading: 'disk', title: t('snapshotsTitle'), subtitle, meta, accessory: prune })] }).el;
  }

  function render() {
    if (!state.loaded) return;
    const nodes = [];
    if (api.readOnly) nodes.push(kit.infoCallout({ tone: 'neutral', icon: 'lock', title: env.c('readOnlyCapsule'), text: t('readOnlyMaint') }));
    nodes.push(diagnosticsGroup(), backupsGroup(), restoreCallout(), storageGroup());
    body.replaceChildren(...nodes);
  }

  return {
    async show() {
      state.visible = true;
      env.frame.setToolbar([]);
      if (state.loaded && state.profile === env.profile() && Date.now() - state.at < 60_000) { render(); env.frame.setFreshness(new Date(state.at)); markReady(); return; }
      await load({ quiet: state.loaded && state.profile === env.profile() });
    },
    hide() { state.visible = false; },
    async refresh() { await load({ quiet: true }); },
    onScope() { /* the next show reloads (profile changed) */ },
    onRestartState() { if (state.loaded) render(); },
    get at() { return state.at; },
    get ready() { return ready; },
    // Harness hooks: start an action or a save without clicking (dev scenarios).
    run: (name) => start(name),
    save: (path) => saveCopy({ path, name: baseName(path) }),
    debugState() {
      return {
        tab: 'maintenance',
        loaded: state.loaded,
        counts: { backups: state.backups.length, snapshots: Array.isArray(state.checkpoints?.sessions) ? state.checkpoints.sessions.length : null },
        actions: Object.fromEntries(Object.entries(state.actions).map(([name, info]) => [name, { state: info.state, exitCode: info.exitCode ?? null, lines: (info.lines || []).length }])),
        running: state.running ? { name: state.running.name, hidden: state.running.hidden } : null,
        backupsSource: state.backupsSource,
        toolingOff: toolingOff(),
        lastSave: state.lastSave,
        newest: state.backups[0]?.name || null,
        errors: state.errors,
        readOnlySkipped: api.readOnly ? ['POST /api/ops/*', 'GET /api/ops/backup/download'] : [],
      };
    },
    unmount() { root.replaceChildren(); },
  };
}
