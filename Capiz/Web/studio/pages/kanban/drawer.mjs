// Capiz › Kanban: the card drawer (DESIGN §6.8; kit.inspector, docked ≥ 880 px, an overlay with Back below).
// GET /api/plugins/kanban/tasks/{id}?board= → {task, comments, events, attachments, links, link_tasks, child_results, runs}
// (plugin_api.py 424-456). Shows the editable title, status / agent / priority, details, description (Edit/Preview),
// result and latest summary, links, problems with Hermes' suggested actions, comments (a running card's worker reads
// them live), activity, runs (Stop run…), the worker log on demand (GET …/log?tail=16384) and attachments
// (Save a copy… through the native save panel). Every write goes through the page's actions (index.mjs), which own
// confirms, toasts and the board refresh. A quiet refresh never replaces what the person is typing.

import { isAbort } from '../../api.mjs';
import { validTargets } from './dnd.mjs';
import { columnTitle, COLUMN_LOOK, normaliseTask, PRIORITIES, priorityKey, eventText, activityRows, outcomeKey, isTaskGone, workerLine } from './model.mjs';

const LOG_TAIL = 16_384;
const ACTIVITY_FIRST = 12;

/**
 * createDrawer({ ctx, t, frame, context, actions, onClose }) → { open(id), refresh({ quiet }), close(), isOpen(), taskId(),
 * task(), debug() }.
 * context(): { board: slug, workflow, served: [names], roster: [names], boardName }.
 * actions: { move, setAssignee, setPriority, saveTitle, saveBody, comment, archive, remove, reclaim, terminate, unblock,
 *            download, openTask } — each returns a promise; true/object = done (the drawer re-reads), false = cancelled.
 */
export function createDrawer({ ctx, t, frame, context, actions, onClose }) {
  const { kit, fmt } = ctx;
  const h = kit.h;
  const state = {
    id: null,
    data: null,          // the /tasks/{id} answer
    task: null,          // normalised task
    error: null,
    loading: false,
    controller: null,
    pending: false,      // a quiet refresh waits for the person to stop typing
    editingBody: false,
    bodyDraft: '',
    bodyPreview: false,
    commentDraft: '',
    activityAll: false,
    logOpen: false,
    log: null,
    logError: null,
    logLoading: false,
    busy: new Set(),
  };
  const body = h('div', { class: 'hs-kb-drawer' });
  const overflowButton = kit.button({ icon: 'more', kind: 'plain', size: 'small', title: t('cardActions'), ariaLabel: t('cardActions'), onClick: (event) => { void kit.showMenu(menuItems(), overflowButton.el || event); } });
  const insp = kit.inspector(frame, {
    onClose: () => {
      state.controller?.abort();
      state.id = null;
      state.data = null;
      state.task = null;
      state.error = null;
      onClose?.();
    },
  });

  body.addEventListener('focusout', () => {
    setTimeout(() => {
      if (state.pending && !isEditing()) { state.pending = false; void load({ quiet: true }); }
    }, 0);
  });

  const statusName = (key) => columnTitle(key, t, context().workflow?.columns?.find((c) => c.key === key)?.label);
  const priorityName = (value) => t(priorityKey(value));
  const readOnly = () => ctx.readOnly;
  const enc = encodeURIComponent;

  function isEditing() {
    const active = document.activeElement;
    if (!active || !body.contains(active)) return false;
    if (active.matches('input, textarea')) return true;
    return state.editingBody;
  }

  // ---------- data ----------
  async function load({ quiet = false } = {}) {
    const id = state.id;
    if (!id) return;
    if (quiet && isEditing()) { state.pending = true; return; }
    state.controller?.abort();
    const controller = new AbortController();
    state.controller = controller;
    state.loading = true;
    if (!quiet || !state.data) renderLoading();
    try {
      const data = await ctx.api.rest(`/api/plugins/kanban/tasks/${enc(id)}`, { query: { board: context().board }, signal: controller.signal });
      if (controller.signal.aborted || state.id !== id) return;
      state.data = data && typeof data === 'object' ? data : {};
      state.task = normaliseTask(state.data.task);
      state.error = null;
    } catch (error) {
      if (isAbort(error) || state.id !== id) return;
      state.error = error;
      if (!quiet || !state.data) state.data = null;
    } finally {
      if (state.controller === controller) { state.loading = false; state.controller = null; }
    }
    if (state.logOpen && state.task) void loadLog({ quiet: true });
    render({ respectEditing: quiet });
  }

  async function loadLog({ quiet = false } = {}) {
    const id = state.id;
    if (!id) return;
    state.logLoading = true;
    if (!quiet) render();
    try {
      const log = await ctx.api.rest(`/api/plugins/kanban/tasks/${enc(id)}/log`, { query: { board: context().board, tail: LOG_TAIL } });
      if (state.id !== id) return;
      state.log = log && typeof log === 'object' ? log : null;
      state.logError = null;
    } catch (error) {
      if (isAbort(error) || state.id !== id) return;
      state.logError = error;
    } finally {
      state.logLoading = false;
    }
    render({ respectEditing: true });
  }

  // ---------- pieces ----------
  function section(title, content, { extra = null, id = '' } = {}) {
    return h('section', { class: 'hs-kb-sec', dataset: { sec: id } },
      h('div', { class: 'hs-kb-sec-head' }, h('h3', { class: 'hs-kb-sec-title', text: title }), extra),
      ...[].concat(content).filter(Boolean));
  }

  function writeGuard(handle, reason = '') {
    if (reason) handle.setDisabled?.(true, reason);
    else kit.disableForReadOnly(handle);
    return handle;
  }

  async function run(key, fn) {
    if (state.busy.has(key)) return;
    state.busy.add(key);
    render();
    try {
      const outcome = await fn();
      if (outcome !== false) await load({ quiet: true });
    } finally {
      state.busy.delete(key);
      render();
    }
  }

  function titleEditor(task) {
    if (readOnly()) return h('h2', { class: 'hs-kb-dtitle is-static', text: task.title });
    const input = h('input', { class: 'hs-kb-dtitle', type: 'text', value: task.title, attrs: { 'aria-label': t('titleField'), spellcheck: 'true', autocomplete: 'off', maxlength: '300' } });
    const commit = () => {
      const next = input.value.trim();
      if (!next) { input.value = task.title; return; }
      if (next === task.title) return;
      void run('title', () => actions.saveTitle(task, next));
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); input.value = task.title; input.blur(); }
    });
    input.addEventListener('blur', commit);
    return input;
  }

  function statusPopup(task) {
    const workflow = context().workflow;
    const targets = validTargets(workflow, task.status);
    const items = [{ id: task.status, title: statusName(task.status), checked: true }];
    if (targets.length) items.push({ separator: true }, ...targets.map((key) => ({ id: key, title: statusName(key) })));
    const control = kit.popup({ label: t('kvStatus'), items, value: task.status, onChange: (key) => {
      control.set(task.status);
      if (key !== task.status) void run('move', () => actions.move(task, key));
    } });
    if (readOnly()) control.setDisabled(true, kit.readOnlyReason());
    else if (!targets.length) control.setDisabled(true, t('noMoves'));
    return control;
  }

  function agentPopup(task) {
    const { served, roster } = context();
    const running = task.status === 'running';
    const names = [...new Set([...served, ...roster, ...(task.assignee ? [task.assignee] : [])])];
    const items = names.map((name) => {
      const notServed = !served.includes(name);
      const off = running && notServed;
      return { id: name, title: name, checked: name === task.assignee, enabled: !off, disabledReason: off ? t('reasonAgentNotServed') : '' };
    });
    items.push({ separator: true }, { id: '', title: t('unassigned'), checked: !task.assignee, enabled: !running, disabledReason: running ? t('reasonRunningKeepsAgent') : '' });
    const control = kit.popup({ label: t('kvAgent'), items, value: task.assignee || '', onChange: (name) => {
      control.set(task.assignee || '');
      if (name !== (task.assignee || '')) void run('assign', () => actions.setAssignee(task, name));
    } });
    if (readOnly()) control.setDisabled(true, kit.readOnlyReason());
    return control;
  }

  function priorityPopup(task) {
    const control = kit.popup({ label: t('kvPriority'), items: PRIORITIES.map((p) => ({ id: String(p.value), title: t(p.key) })), value: String(PRIORITIES.find((p) => p.key === priorityKey(task.priority))?.value ?? 0), onChange: (value) => {
      void run('priority', () => actions.setPriority(task, Number(value)));
    } });
    if (readOnly()) control.setDisabled(true, kit.readOnlyReason());
    return control;
  }

  function propertyBar(task) {
    const field = (label, control) => h('label', { class: 'hs-kb-prop' }, h('span', { class: 'hs-kb-prop-label', text: label }), control.el);
    return h('div', { class: 'hs-kb-props' }, field(t('kvStatus'), statusPopup(task)), field(t('kvAgent'), agentPopup(task)), field(t('kvPriority'), priorityPopup(task)));
  }

  function details(task) {
    const kv = (label, value, { mono = false } = {}) => kit.row({ kv: true, title: label, meta: mono ? h('span', { class: 'hs-kb-mono', text: value }) : value });
    const when = (seconds) => (seconds ? fmt.relTime(seconds * 1000) : '—');
    const rows = [];
    rows.push(kv(t('kvCreated'), task.createdBy ? t('kvCreatedBy', { when: when(task.createdAt), who: task.createdBy }) : when(task.createdAt)));
    if (task.startedAt) rows.push(kv(t('kvStarted'), when(task.startedAt)));
    if (task.completedAt) rows.push(kv(t('kvFinished'), when(task.completedAt)));
    if (task.status === 'running' && task.lastHeartbeatAt) rows.push(kv(t('kvHeartbeat'), when(task.lastHeartbeatAt)));
    const ws = task.workspaceKind === 'worktree' ? t('workspaceWorktree') : task.workspaceKind === 'dir' ? t('workspaceDir') : task.workspaceKind ? t('workspaceScratch') : '';
    if (ws) rows.push(kv(t('kvWorkspace'), ws));
    if (task.tenant) rows.push(kv(t('kvTenant'), task.tenant));
    const boardName = context().boardName;
    if (boardName) rows.push(kv(t('kvBoard'), boardName));
    rows.push(kv(t('kvId'), task.id, { mono: true }));
    return section(t('sectionDetails'), kit.insetGroup({ rows }).el, { id: 'details' });
  }

  function description(task) {
    const editable = !readOnly();
    if (state.editingBody) {
      const area = kit.textInput({ value: state.bodyDraft, multiline: true, rows: 8, placeholder: t('fieldDescriptionPlaceholder'), onInput: (value) => { state.bodyDraft = value; } });
      area.el.classList.add('hs-kb-desc-input');
      // Esc leaves the editor (the inspector would otherwise close and drop the draft).
      area.el.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        state.editingBody = false;
        state.bodyPreview = false;
        render();
      });
      const preview = state.bodyPreview ? h('div', { class: 'hs-kb-md' }, kit.markdown(state.bodyDraft || t('noDescription'))) : null;
      const toggle = kit.button({ label: state.bodyPreview ? t('editDescription') : t('previewDescription'), kind: 'plain', size: 'small', onClick: () => { state.bodyPreview = !state.bodyPreview; render(); } });
      const cancel = kit.button({ label: t('cancelEdit'), size: 'small', onClick: () => { state.editingBody = false; state.bodyPreview = false; render(); } });
      const save = kit.button({ label: t('saveDescription'), kind: 'primary', size: 'small', busy: state.busy.has('body'), onClick: () => {
        const text = state.bodyDraft;
        void run('body', async () => {
          const ok = await actions.saveBody(task, text);
          if (ok !== false) { state.editingBody = false; state.bodyPreview = false; }
          return ok;
        });
      } });
      const content = state.bodyPreview ? preview : area.el;
      setTimeout(() => { if (!state.bodyPreview && area.el.isConnected && !body.contains(document.activeElement)) area.el.focus(); }, 0);
      return section(t('sectionDescription'), [content, h('div', { class: 'hs-kb-row-actions' }, toggle.el, h('span', { class: 'hs-kb-spacer' }), cancel.el, save.el)], { id: 'description' });
    }
    const edit = editable ? kit.button({ label: t('editDescription'), kind: 'plain', size: 'small', icon: 'edit', onClick: () => { state.editingBody = true; state.bodyDraft = task.body; state.bodyPreview = false; render(); } }) : null;
    const content = task.body ? h('div', { class: 'hs-kb-md' }, kit.markdown(task.body)) : h('p', { class: 'hs-kb-muted', text: t('noDescription') });
    return section(t('sectionDescription'), content, { extra: edit?.el, id: 'description' });
  }

  function resultBlocks(task) {
    const out = [];
    if (task.result) out.push(section(t('sectionResult'), h('div', { class: 'hs-kb-md is-result' }, kit.markdown(task.result)), { id: 'result' }));
    const summary = String(state.data?.task?.latest_summary || '');
    if (summary && summary !== task.result) out.push(section(t('sectionSummary'), h('div', { class: 'hs-kb-md' }, kit.markdown(summary)), { id: 'summary' }));
    return out;
  }

  function linkRows(ids, linkTasks) {
    return ids.map((id) => {
      const info = linkTasks.find((item) => item?.id === id) || { id, title: id, status: '' };
      const look = COLUMN_LOOK[info.status];
      return kit.row({
        id,
        leading: h('span', { class: ['hs-kb-colglyph', `is-${info.status}`] }, kit.icon(look?.icon || 'dot', { size: 12 })),
        title: String(info.title || id),
        meta: info.status ? statusName(info.status) : '',
        accessory: 'chevron',
        onOpen: () => actions.openTask(id),
      });
    });
  }

  function links() {
    const data = state.data || {};
    const parents = Array.isArray(data.links?.parents) ? data.links.parents : [];
    const children = Array.isArray(data.links?.children) ? data.links.children : [];
    if (!parents.length && !children.length) return null;
    const linkTasks = Array.isArray(data.link_tasks) ? data.link_tasks : [];
    const groups = [];
    if (parents.length) groups.push(kit.insetGroup({ title: t('sectionDependsOn'), count: parents.length, rows: linkRows(parents, linkTasks) }).el);
    if (children.length) groups.push(kit.insetGroup({ title: t('sectionBlocks'), count: children.length, rows: linkRows(children, linkTasks) }).el);
    return section(t('sectionLinks'), groups, { id: 'links' });
  }

  function diagnostics(task) {
    const list = Array.isArray(state.data?.task?.diagnostics) ? state.data.task.diagnostics : task.diagnostics;
    if (!list.length) return null;
    const cards = list.map((diag) => {
      const sev = String(diag?.severity || 'warning');
      const tone = sev === 'critical' || sev === 'error' ? 'danger' : 'warn';
      const buttons = [];
      const hints = [];
      const acts = Array.isArray(diag?.actions) ? [...diag.actions].sort((a, b) => Number(Boolean(b?.suggested)) - Number(Boolean(a?.suggested))) : [];
      for (const act of acts) {
        const kind = String(act?.kind || '');
        const suggested = Boolean(act?.suggested);
        const make = (label, onClick, reason = '') => {
          const button = kit.button({ label, size: 'small', kind: suggested ? 'primary' : 'secondary', onClick });
          writeGuard(button, reason);
          buttons.push(button.el);
        };
        if (kind === 'reclaim') make(t('diagReclaim'), () => void run('reclaim', () => actions.reclaim(task)), task.status === 'running' ? '' : t('noMoves'));
        else if (kind === 'unblock') make(t('diagUnblock'), () => void run('move', () => actions.unblock(task)));
        else if (kind === 'reassign') make(t('diagReassign'), (event) => { void pickAgent(task, event); });
        else if (kind === 'comment') {
          const button = kit.button({ label: t('diagComment'), size: 'small', kind: suggested ? 'primary' : 'secondary', onClick: () => body.querySelector('.hs-kb-comment-input')?.focus() });
          writeGuard(button);
          buttons.push(button.el);
        } else if (kind === 'cli_hint' && act?.payload?.command) {
          hints.push(h('p', { class: 'hs-kb-diag-hint' }, kit.icon('terminal', { size: 12 }), h('span', { text: t('diagCommand', { command: '' }).trim() }), h('code', { class: 'hs-kb-mono', text: String(act.payload.command) })));
        }
      }
      const sevLabel = sev === 'critical' ? t('diagSeverityCritical') : sev === 'error' ? t('diagSeverityError') : t('diagSeverityWarning');
      return h('div', { class: ['hs-kb-diag', `is-${tone}`] },
        h('div', { class: 'hs-kb-diag-head' }, kit.icon(tone === 'danger' ? 'error' : 'warning', { size: 14 }), h('strong', { text: String(diag?.title || sevLabel) }), kit.badge({ text: sevLabel, tone })),
        diag?.detail ? h('p', { class: 'hs-kb-diag-text', text: String(diag.detail) }) : null,
        ...hints,
        buttons.length ? h('div', { class: 'hs-kb-row-actions' }, ...buttons) : null);
    });
    return section(t('sectionDiagnostics'), cards, { id: 'diagnostics' });
  }

  async function pickAgent(task, anchor) {
    const { served } = context();
    const running = task.status === 'running';
    const items = served.filter((name) => name !== task.assignee).map((name) => ({ id: name, title: name }));
    if (!items.length) return;
    const choice = await kit.showMenu(items, anchor?.currentTarget || anchor);
    if (choice) void run('assign', () => actions.setAssignee(task, choice, { running }));
  }

  function comments(task) {
    const list = Array.isArray(state.data?.comments) ? state.data.comments : [];
    const rows = list.length
      ? list.map((comment) => h('div', { class: 'hs-kb-comment' },
        h('div', { class: 'hs-kb-comment-head' }, kit.monogram(String(comment?.author || '?'), { shape: 'circle', size: 18 }), h('strong', { text: String(comment?.author || '—') }), h('span', { class: 'hs-kb-muted', text: comment?.created_at ? fmt.relTime(Number(comment.created_at) * 1000) : '' })),
        h('div', { class: 'hs-kb-md is-comment' }, kit.markdown(String(comment?.body || '')))))
      : [h('p', { class: 'hs-kb-muted', text: t('noComments') })];
    const input = kit.textInput({ value: state.commentDraft, multiline: true, rows: 2, placeholder: t('commentPlaceholder'), onInput: (value) => { state.commentDraft = value; send.setDisabled(!value.trim() || readOnly(), readOnly() ? kit.readOnlyReason() : ''); } });
    input.el.classList.add('hs-kb-comment-input');
    const send = kit.button({ label: t('commentSend'), kind: 'primary', size: 'small', busy: state.busy.has('comment'), onClick: () => {
      const text = state.commentDraft.trim();
      if (!text) return;
      void run('comment', async () => {
        const ok = await actions.comment(task, text);
        if (ok !== false) state.commentDraft = '';
        return ok;
      });
    } });
    send.setDisabled(!state.commentDraft.trim());
    input.el.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); send.click(); }
      else if (event.key === 'Escape' && input.el.value) { event.preventDefault(); event.stopPropagation(); input.el.blur(); }
    });
    if (readOnly()) { input.setDisabled(true, kit.readOnlyReason()); kit.disableForReadOnly(send); }
    const note = readOnly()
      ? h('p', { class: 'hs-kb-live-note is-readonly' }, kit.icon('lock', { size: 12 }), h('span', { text: kit.readOnlyReason() }))
      : task.status === 'running' ? h('p', { class: 'hs-kb-live-note' }, kit.icon('bolt', { size: 12 }), h('span', { text: t('commentLive') })) : null;
    return section(t('sectionComments'), [...rows, h('div', { class: 'hs-kb-composer' }, input.el, h('div', { class: 'hs-kb-row-actions' }, note, h('span', { class: 'hs-kb-spacer' }), send.el))], { id: 'comments' });
  }

  function activity() {
    const rows = activityRows(state.data?.events);
    if (!rows.length) return section(t('sectionActivity'), h('p', { class: 'hs-kb-muted', text: t('noActivity') }), { id: 'activity' });
    const shown = state.activityAll ? rows : rows.slice(0, ACTIVITY_FIRST);
    const list = h('ol', { class: 'hs-kb-activity' }, ...shown.map((event) => h('li', { class: ['hs-kb-act', `is-${String(event.kind || '').replace(/[^a-z_]/g, '')}`] },
      h('span', { class: 'hs-kb-act-dot', attrs: { 'aria-hidden': 'true' } }),
      h('span', { class: 'hs-kb-act-text', text: eventText(event, { t, columnName: statusName, priorityName }) }),
      h('span', { class: 'hs-kb-act-time', text: event.created_at ? fmt.relTime(Number(event.created_at) * 1000) : '' }))));
    const more = rows.length - shown.length;
    const moreButton = more > 0 ? kit.button({ label: t('showAllActivity', { count: more }), kind: 'plain', size: 'small', onClick: () => { state.activityAll = true; render(); } }) : null;
    return section(t('sectionActivity'), [list, moreButton?.el], { id: 'activity' });
  }

  function runs(task) {
    const list = (Array.isArray(state.data?.runs) ? state.data.runs : []).slice().sort((a, b) => (Number(b?.id) || 0) - (Number(a?.id) || 0));
    if (!list.length) return section(t('sectionRuns'), h('p', { class: 'hs-kb-muted', text: t('noRuns') }), { id: 'runs' });
    const rows = list.map((runRow) => {
      const active = runRow?.status === 'running' && !runRow?.ended_at;
      const started = Number(runRow?.started_at) || null;
      const ended = Number(runRow?.ended_at) || null;
      const line = active
        ? t('runRunning', { when: started ? fmt.relTime(started * 1000) : '—' })
        : t('runEnded', { outcome: t(outcomeKey(runRow)), when: ended ? fmt.relTime(ended * 1000) : '—' });
      const took = !active && started && ended && ended > started ? ` · ${t('runDuration', { time: fmt.duration(ended - started) })}` : '';
      const detail = String(runRow?.error || runRow?.summary || '').trim();
      let accessory = null;
      if (active) {
        const stop = kit.button({ label: t('stopRun'), kind: 'destructive', size: 'small', busy: state.busy.has(`terminate:${runRow.id}`), onClick: () => void run(`terminate:${runRow.id}`, () => actions.terminate(task, runRow)) });
        writeGuard(stop);
        accessory = stop;
      }
      return kit.row({
        id: String(runRow?.id ?? ''),
        leading: kit.statusDot({ tone: active ? 'accent' : /crash|fail|gave|timed/.test(String(runRow?.outcome || '')) ? 'danger' : 'neutral', pulse: active }),
        title: t('runTitle', { id: runRow?.id ?? '?', agent: String(runRow?.profile || '—') }),
        subtitle: `${line}${took}${detail ? ` · ${detail}` : ''}`,
        accessory,
      });
    });
    return section(t('sectionRuns'), kit.insetGroup({ rows }).el, { id: 'runs' });
  }

  function workerLog() {
    if (!state.logOpen) {
      const show = kit.button({ label: t('logShow'), size: 'small', icon: 'log', onClick: () => { state.logOpen = true; void loadLog(); } });
      return section(t('sectionLog'), h('div', { class: 'hs-kb-row-actions' }, show.el), { id: 'log' });
    }
    const refresh = kit.button({ label: t('logRefresh'), kind: 'plain', size: 'small', icon: 'refresh', busy: state.logLoading, onClick: () => void loadLog() });
    let content;
    if (state.logError) content = kit.errorState({ error: state.logError, onRetry: () => void loadLog() });
    else if (!state.log) content = kit.skeleton({ kind: 'mono', count: 4 });
    else if (!state.log.exists) content = h('p', { class: 'hs-kb-muted', text: t('logMissing') });
    else if (!String(state.log.content || '').trim()) content = h('p', { class: 'hs-kb-muted', text: t('logEmpty') });
    else {
      const viewer = kit.monoViewer({ lines: String(state.log.content).replace(/\n$/, '').split('\n'), wrap: true, levels: true, maxLines: 600 });
      viewer.el.classList.add('hs-kb-log');
      content = [state.log.truncated ? h('p', { class: 'hs-kb-muted', text: t('logTruncated') }) : null, viewer.el];
    }
    return section(t('sectionLog'), content, { extra: refresh.el, id: 'log' });
  }

  function attachments() {
    const list = Array.isArray(state.data?.attachments) ? state.data.attachments : [];
    if (!list.length) return null;
    const rows = list.map((item) => {
      const save = kit.button({ label: t('saveCopy'), kind: 'plain', size: 'small', icon: 'download', busy: state.busy.has(`att:${item.id}`), onClick: () => void run(`att:${item.id}`, async () => { await actions.download(item); return false; }) });
      return kit.row({
        id: String(item?.id ?? ''),
        leading: 'file',
        title: String(item?.filename || '—'),
        subtitle: [Number.isFinite(Number(item?.size)) ? fmt.bytes(Number(item.size)) : '', item?.uploaded_by ? String(item.uploaded_by) : '', item?.created_at ? fmt.relTime(Number(item.created_at) * 1000) : ''].filter(Boolean).join(' · '),
        accessory: save,
      });
    });
    return section(t('sectionAttachments'), kit.insetGroup({ rows }).el, { id: 'attachments' });
  }

  function footer(task) {
    const running = task.status === 'running';
    const list = [];
    if (running) {
      const requeue = kit.button({ label: t('requeue'), icon: 'restart', busy: state.busy.has('reclaim'), onClick: () => void run('reclaim', () => actions.reclaim(task)) });
      list.push(writeGuard(requeue));
    }
    if (task.status !== 'archived') {
      const archive = kit.button({ label: t('archiveCard'), icon: 'archive', busy: state.busy.has('archive'), onClick: () => void run('archive', () => actions.archive(task)) });
      list.push(writeGuard(archive));
    }
    const remove = kit.button({ label: t('deleteCard'), kind: 'destructive', icon: 'trash', busy: state.busy.has('delete'), onClick: () => void actions.remove(task) });
    writeGuard(remove, readOnly() ? '' : (running ? t('deleteRunningReason') : ''));
    list.push(remove);
    return h('div', { class: 'hs-kb-dfoot' }, ...list.map((b) => b.el));
  }

  function menuItems() {
    const task = state.task;
    if (!task) return [];
    const writable = !readOnly();
    const targets = validTargets(context().workflow, task.status);
    const items = [{ id: 'h-move', title: t('moveTo'), header: true }];
    if (targets.length) items.push(...targets.map((key) => ({ id: `move:${key}`, title: statusName(key), enabled: writable, onSelect: () => void run('move', () => actions.move(task, key)) })));
    else items.push({ id: 'none', title: t('noMoves'), enabled: false });
    items.push({ separator: true });
    if (task.status === 'running') items.push({ id: 'reclaim', title: t('requeue'), enabled: writable, onSelect: () => void run('reclaim', () => actions.reclaim(task)) });
    if (task.status !== 'archived') items.push({ id: 'archive', title: t('archiveCard'), enabled: writable, onSelect: () => void run('archive', () => actions.archive(task)) });
    items.push({ id: 'delete', title: t('deleteCard'), enabled: writable && task.status !== 'running', disabledReason: writable && task.status === 'running' ? t('reasonRunningDelete') : '', onSelect: () => void actions.remove(task) });
    return items;
  }

  // ---------- rendering ----------
  function headerTitle(task) {
    return statusName(task?.status || '') || t('title');
  }

  function renderLoading() {
    insp.open(h('div', { class: 'hs-kb-drawer' }, kit.skeleton({ kind: 'rows', count: 6 })), { title: t('drawerLoading'), actions: [] });
  }

  function render({ respectEditing = false } = {}) {
    if (!state.id) return;
    if (!state.data && state.error) {
      const gone = isTaskGone(state.error);
      const content = gone
        ? kit.emptyState({ icon: 'kanban', title: t('drawerGone'), message: t('drawerGoneMessage') })
        : kit.errorState({ error: state.error, onRetry: () => void load() });
      insp.open(h('div', { class: 'hs-kb-drawer' }, content), { title: gone ? t('drawerGone') : kit.errorTitle(state.error), actions: [] });
      return;
    }
    if (!state.data || !state.task) return;
    if (respectEditing && isEditing() && insp.isOpen() && body.isConnected) { state.pending = true; return; }
    const task = state.task;
    const keep = insp.body?.scrollTop || 0;
    const line = workerLine(task, Math.floor(Date.now() / 1000));
    body.replaceChildren(...[
      titleEditor(task),
      line ? h('p', { class: ['hs-kb-dline', line.state === 'quiet' ? 'is-warn' : 'is-live'] }, kit.statusDot({ tone: line.state === 'quiet' ? 'warn' : 'accent', pulse: line.state !== 'quiet' }), h('span', { text: line.state === 'quiet' ? t('cardQuiet', { time: line.age }) : (line.age ? t('cardWorkingFor', { time: line.age }) : t('cardWorking')) })) : null,
      propertyBar(task),
      diagnostics(task),
      description(task),
      ...resultBlocks(task),
      links(),
      comments(task),
      details(task),
      activity(),
      runs(task),
      workerLog(),
      attachments(),
      footer(task),
    ].filter(Boolean));
    const wasOpen = insp.isOpen();
    if (!wasOpen || !body.isConnected) insp.open(body, { title: headerTitle(task), actions: [overflowButton] });
    else insp.setTitle(headerTitle(task));
    if (insp.body) insp.body.scrollTop = keep;
  }

  return {
    async open(id) {
      if (!id) return;
      if (state.id !== id) {
        state.id = id;
        state.data = null;
        state.task = null;
        state.error = null;
        state.editingBody = false;
        state.bodyPreview = false;
        state.commentDraft = '';
        state.activityAll = false;
        state.logOpen = false;
        state.log = null;
        state.logError = null;
        state.pending = false;
      }
      await load();
    },
    async refresh({ quiet = true } = {}) { if (state.id) await load({ quiet }); },
    close() { insp.close(); },
    isOpen: () => insp.isOpen() && Boolean(state.id),
    taskId: () => state.id,
    task: () => state.task,
    debug: () => ({ id: state.id, loaded: Boolean(state.data), error: state.error?.kind || null, status: state.task?.status || null, logOpen: state.logOpen, editing: state.editingBody, pending: state.pending }),
  };
}
