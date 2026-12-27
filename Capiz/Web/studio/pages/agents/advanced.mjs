// Capiz › Agents › Advanced (DESIGN §6.9): approvals, setup problems, the Terminal setup command, and Export…,
// Rename… and Delete…
//   Approvals: options from GET /api/config/schema ('approvals.mode'), value from GET /api/config (only the approvals
//     section is kept), saved with PUT /api/config {config:{approvals:{mode}}}; "Don't ask" asks first. A 409 for a
//     package-managed install or an admin-locked key arrives as a refusal ("Cannot …"; api.mjs classifyRestError),
//     not "someone else changed this".
//   Setup problems: GET /api/config/issues (503 → "couldn't check right now").
//   Setup command: GET /api/profiles/{n}/setup-command, with Copy.
// Read-only test: the approval pop-up, Export, Rename and Delete are off; Copy stays.

import { isAbort } from '../../api.mjs';
import * as logic from './logic.mjs';
import { approvalLabel } from './overview.mjs';


export function createAdvanced(env) {
  const { ctx, t, data, name, actions } = env;
  const { kit } = ctx;
  const h = kit.h;
  const el = h('div', { class: 'hs-ag-view hs-ag-advanced' }, kit.skeleton({ kind: 'group', count: 3 }));
  let results = null;
  let saving = false;

  const value = (key) => (results?.[key] && 'value' in results[key] ? results[key].value : undefined);
  const errorOf = (key) => (results?.[key]?.error && !isAbort(results[key].error) ? results[key].error : null);

  function approvalsGroup(row) {
    const config = value('config');
    const schema = value('schema');
    const options = logic.approvalOptions(schema);
    const mode = config ? logic.approvalMode(config) : null;
    let control;
    if (errorOf('config')) control = h('span', { class: 'hs-ag-muted', title: errorOf('config')?.message || '', text: t('couldNotRead') });
    else if (!config) control = kit.spinner({ size: 12 });
    else {
      const popup = kit.popup({
        label: t('fieldApprovals'),
        items: options.map((id) => ({ id, title: approvalLabel(t, id) })),
        value: mode,
        ariaLabel: t('approvalsAria', { name }),
        onChange: (next) => { void setMode(next, popup, mode); },
      });
      kit.disableForReadOnly(popup);
      if (saving) popup.setDisabled(true, t('saving'));
      control = popup;
    }
    const detail = mode ? t(`approvalHelp_${mode}`) : '';
    const rows = [kit.row({ id: 'adv-approvals', leading: 'shield', title: t('approvalsRow'), subtitle: detail === `approvalHelp_${mode}` ? '' : detail, accessory: control })];
    return kit.insetGroup({ title: t('approvalsTitle'), rows, footer: t('appliesNewChatsApps') }).el;
  }

  function issuesGroup() {
    const error = errorOf('issues');
    const issues = logic.normaliseIssues(value('issues'));
    const rows = [];
    if (error) rows.push(kit.row({ id: 'adv-issues-error', leading: 'info', title: error.kind === 'unavailable' ? t('issuesUnavailable') : t('issuesError'), subtitle: error.kind === 'unavailable' ? t('issuesUnavailableText') : (error.message || '') }));
    else if (!issues) rows.push(kit.row({ id: 'adv-issues-wait', title: t('loadingShort') }));
    else if (!issues.length) rows.push(kit.row({ id: 'adv-issues-none', leading: h('span', { class: 'hs-ag-glyph is-ok' }, kit.icon('check', { size: 13 })), title: t('issuesNone') }));
    else {
      issues.forEach((issue, index) => {
        rows.push(kit.row({
          id: `adv-issue-${index}`,
          leading: h('span', { class: ['hs-ag-glyph', issue.severity === 'error' ? 'is-danger' : 'is-warn'] }, kit.icon(issue.severity === 'error' ? 'error' : 'warning', { size: 13 })),
          title: h('span', { class: 'hs-ag-wrap', text: issue.message }),
          subtitle: issue.hint ? h('span', { class: 'hs-ag-wrap', text: issue.hint }) : '',
        }));
      });
    }
    const group = kit.insetGroup({ title: t('issuesTitle'), count: issues && issues.length ? issues.length : null, rows, footer: issues && issues.length ? t('issuesFooter') : '' });
    group.el.classList.add('hs-ag-issues');
    return group.el;
  }

  function setupGroup(row) {
    const command = logic.setupCommand(value('setup'), row.name);
    const copy = kit.button({ label: ctx.common('copy'), kind: 'secondary', size: 'small', icon: 'copy', onClick: () => { void actions.copyText(command, copy); } });
    const rows = [kit.row({ id: 'adv-setup', leading: 'terminal', title: t('setupRow'), subtitle: h('code', { class: 'hs-ag-code', text: command }), accessory: copy })];
    return kit.insetGroup({ title: t('setupTitle'), rows, footer: t('setupFooter') }).el;
  }

  function manageGroup(row) {
    const exportBtn = kit.button({ label: t('exportEllipsis'), kind: 'secondary', size: 'small', icon: 'download', onClick: () => { void actions.exportAgent(row, exportBtn); } });
    kit.disableForReadOnly(exportBtn);
    const renameBtn = kit.button({ label: t('renameEllipsis'), kind: 'secondary', size: 'small', icon: 'edit', onClick: () => { void actions.rename(row); } });
    const deleteBtn = kit.button({ label: t('deleteEllipsis'), kind: 'destructive', size: 'small', icon: 'trash', onClick: () => { void actions.remove(row); } });
    const rows = [kit.row({ id: 'adv-export', leading: 'download', title: t('exportRow'), subtitle: t('exportText'), accessory: exportBtn })];
    if (row.isDefault) {
      rows.push(kit.row({ id: 'adv-rename', leading: 'edit', title: t('renameRow'), subtitle: t('renameDefaultText'), accessory: renameBtn }));
      renameBtn.setDisabled(true, t('renameDefaultText'));
    } else {
      rows.push(kit.row({ id: 'adv-rename', leading: 'edit', title: t('renameRow'), subtitle: t('renameText'), accessory: renameBtn }));
      kit.disableForReadOnly(renameBtn);
    }
    const reason = actions.deleteBlocked(row);
    rows.push(kit.row({ id: 'adv-delete', leading: 'trash', title: t('deleteRow'), subtitle: reason || t('deleteText'), accessory: deleteBtn }));
    if (reason) deleteBtn.setDisabled(true, reason);
    else kit.disableForReadOnly(deleteBtn);
    return kit.insetGroup({ title: t('manageTitle'), rows }).el;
  }

  function render() {
    const row = env.rowOf(name);
    if (!row || !results) return;
    el.replaceChildren(h('div', { class: 'hs-ag-stack' }, approvalsGroup(row), issuesGroup(), setupGroup(row), manageGroup(row)));
  }

  async function setMode(next, popup, previous) {
    if (ctx.readOnly || saving || next === previous) return;
    if (next === 'off') {
      const ok = await kit.confirm({
        title: t('approvalsOffTitle', { name }),
        message: t('approvalsOffMessage'),
        bullets: [t('approvalsOffBullet')],
        confirmLabel: t('approvalsOffConfirm'),
      });
      if (!ok) { popup.set(previous); return; }
    }
    saving = true;
    render();
    try {
      await ctx.api.rest('/api/config', { method: 'PUT', profile: name, body: { config: { approvals: { mode: next } } } });
      data.invalidate(name, 'config');
      ctx.toast({ kind: 'success', title: t('approvalsSaved', { name, mode: approvalLabel(t, next) }), detail: t('appliesNewChatsApps') });
      results.config = { value: await data.get(name, 'config', { force: true }) };
    } catch (error) {
      if (!isAbort(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.fullMessage ?? error?.message ?? '' });
    } finally {
      saving = false;
      render();
    }
  }

  return {
    el,
    async load({ force = false } = {}) {
      const row = env.rowOf(name);
      if (row && row.status === 'starting' && !row.served) {
        el.replaceChildren(kit.emptyState({ icon: 'agents', title: t('startingTitle', { name }), message: t('startingMessage') }));
        return;
      }
      results = await data.many(name, ['config', 'schema', 'issues', 'setup'], { force });
      render();
    },
    rowChanged() { render(); },
    debug() {
      const config = value('config');
      return {
        loaded: Boolean(results),
        approvals: config ? logic.approvalMode(config) : null,
        issues: (logic.normaliseIssues(value('issues')) || []).length,
        errors: ['config', 'schema', 'issues', 'setup'].filter((key) => errorOf(key)),
      };
    },
    setMode: (mode) => {
      const config = value('config');
      return setMode(mode, { set() {} }, config ? logic.approvalMode(config) : null);
    },
  };
}
