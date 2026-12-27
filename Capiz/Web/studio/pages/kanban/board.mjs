// Capiz › Kanban: the board (DESIGN §6.8, layout L4). Columns come from Hermes' workflow, in its order, with
// Capiz's own glyphs; locked columns (drag_target:false) show a lock and never take a drop. Optional lanes by agent.
// Cards move by pointer drag (only to the targets dnd.mjs allows; a refused drop is explained before anything is sent)
// or from the card's context menu ("Move to …", the keyboard way: Shift-F10 or the menu key on a focused card).
// Rendering is a full redraw of the visible board; scroll position and the focused card survive it.

import { validTargets, canDrop } from './dnd.mjs';
import { COLUMN_LOOK, columnTitle, laneGroups, priorityLevel, priorityKey, workerLine, UNASSIGNED } from './model.mjs';

const FLAT_CAP = 60;
const LANE_CAP = 24;
const DRAG_SLOP = 5;
const EDGE = 56;

/**
 * createBoard({ ctx, t, onOpen(task), onMove(task, toKey, { lane }), onRefused(task, toKey, reason), menuFor(task), onDragEnd() })
 * → { el, render(view), focusCard(id), revealCard(id), dragging() }
 * view: { board (filtered), workflow, lanes, served, selectedId, pending: Set<id>, readOnly, now (s), collapsed: Set<laneId>,
 *         onToggleLane(laneId) }
 */
export function createBoard({ ctx, t, onOpen, onMove, onRefused, menuFor, onDragEnd }) {
  const { kit, fmt } = ctx;
  const h = kit.h;
  const grid = h('div', { class: 'hs-kb-grid' });
  const scroller = h('div', { class: 'hs-kb-board', role: 'region', aria: { label: t('boardRegion') }, tabIndex: -1 }, grid);
  const el = h('div', { class: 'hs-kb-board-wrap' }, scroller);
  const expanded = new Set();            // "<lane>|<column>" cells showing every card
  let view = null;
  let drag = null;
  let suppressClick = false;

  const cardTitle = (task) => task.title || task.id;

  function statusName(key) {
    const column = view?.workflow?.columns?.find((c) => c.key === key);
    return columnTitle(key, t, column?.label);
  }

  // ---------- cards ----------
  function priorityBadge(task) {
    const level = priorityLevel(task.priority);
    if (level === 0) return null;
    const tone = level >= 2 ? 'danger' : level === 1 ? 'warn' : 'neutral';
    return h('span', { class: ['hs-kb-chip', `is-${tone}`] }, kit.icon('kanban:flag', { size: 10 }), h('span', { text: t(priorityKey(task.priority)) }));
  }

  function warningBadge(task) {
    const count = task.warnings?.count || task.diagnostics.length;
    if (!count) return null;
    const sev = task.warnings?.severity || task.diagnostics[0]?.severity || 'warning';
    const tone = sev === 'critical' || sev === 'error' ? 'danger' : 'warn';
    const label = t('cardWarnings', { count });
    return h('span', { class: ['hs-kb-chip', `is-${tone}`], title: label, aria: { label } }, kit.icon('warning', { size: 10 }), h('span', { text: fmt.num(count) }));
  }

  function statusLine(task) {
    const now = view.now;
    if (task.status === 'running') {
      const line = workerLine(task, now);
      if (!line) return null;
      const quiet = line.state === 'quiet';
      const text = quiet ? t('cardQuiet', { time: line.age }) : (line.age ? t('cardWorkingFor', { time: line.age }) : t('cardWorking'));
      return h('div', { class: ['hs-kb-card-line', quiet ? 'is-warn' : 'is-live'] }, kit.statusDot({ tone: quiet ? 'warn' : 'accent', pulse: !quiet }), h('span', { text }));
    }
    if (task.status === 'scheduled' && task.scheduledUntil) {
      return h('div', { class: 'hs-kb-card-line' }, kit.icon('clock', { size: 11 }), h('span', { text: t('cardUntil', { when: fmt.relTime(task.scheduledUntil * 1000) }) }));
    }
    if (task.status === 'done' && task.completedAt) {
      return h('div', { class: 'hs-kb-card-line is-muted' }, h('span', { text: t('cardDone', { when: fmt.relTime(task.completedAt * 1000) }) }));
    }
    return null;
  }

  function metaRow(task) {
    const parts = [];
    if (task.assignee) {
      parts.push(h('span', { class: 'hs-kb-agent' }, kit.monogram(task.assignee, { shape: 'circle', size: 16 }), h('span', { class: 'hs-kb-agent-name', text: task.assignee })));
    } else {
      parts.push(h('span', { class: 'hs-kb-agent is-none' }, kit.icon('person', { size: 12 }), h('span', { class: 'hs-kb-agent-name', text: t('unassigned') })));
    }
    const extras = [];
    if (task.progress) {
      const label = t('cardProgress', { done: task.progress.done, total: task.progress.total });
      extras.push(h('span', { class: 'hs-kb-meta-item', title: label, aria: { label } }, kit.icon('kanban:subtasks', { size: 11 }), h('span', { text: `${task.progress.done}/${task.progress.total}` })));
    } else if (task.parents && task.status === 'todo') {
      const label = t('cardWaiting', { count: task.parents });
      extras.push(h('span', { class: 'hs-kb-meta-item', title: label, aria: { label } }, kit.icon('link', { size: 11 }), h('span', { text: fmt.num(task.parents) })));
    }
    if (task.comments) {
      const label = t('cardComments', { count: task.comments });
      extras.push(h('span', { class: 'hs-kb-meta-item', title: label, aria: { label } }, kit.icon('message', { size: 11 }), h('span', { text: fmt.num(task.comments) })));
    }
    return h('div', { class: 'hs-kb-card-meta' }, ...parts, h('span', { class: 'hs-kb-meta-extras' }, ...extras));
  }

  function cardLabel(task) {
    return t('cardLabel', { title: cardTitle(task), status: statusName(task.status), agent: task.assignee ? t('cardAgentPart', { agent: task.assignee }) : '' });
  }

  function cardNode(task, laneId) {
    const chips = [priorityBadge(task), warningBadge(task)].filter(Boolean);
    const node = h('article', {
      class: ['hs-kb-card', task.status === 'running' && 'is-running', view.selectedId === task.id && 'is-selected', view.pending?.has(task.id) && 'is-pending', view.readOnly && 'is-static'],
      tabIndex: 0,
      role: 'button',
      dataset: { id: task.id, status: task.status, lane: laneId ?? '' },
      aria: { label: cardLabel(task), pressed: String(view.selectedId === task.id) },
    },
    chips.length ? h('div', { class: 'hs-kb-card-chips' }, ...chips) : null,
    h('h3', { class: 'hs-kb-card-title', text: cardTitle(task) }),
    statusLine(task),
    metaRow(task));
    node.addEventListener('click', (event) => {
      if (suppressClick) { event.preventDefault(); return; }
      onOpen?.(task);
    });
    node.addEventListener('keydown', (event) => onCardKey(event, task, node));
    kit.contextMenu(node, () => menuFor?.(task) || []);
    if (!view.readOnly) node.addEventListener('pointerdown', (event) => onPointerDown(event, task, node, laneId));
    return node;
  }

  function onCardKey(event, task, node) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpen?.(task);
      return;
    }
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      void kit.showMenu(menuFor?.(task) || [], node);
      return;
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      const next = neighbour(node, event.key);
      if (next) { event.preventDefault(); next.focus(); next.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }
    }
  }

  function neighbour(node, key) {
    const cell = node.closest('.hs-kb-cell');
    if (!cell) return null;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const cards = [...cell.querySelectorAll('.hs-kb-card')];
      const index = cards.indexOf(node);
      return cards[index + (key === 'ArrowDown' ? 1 : -1)] || null;
    }
    const cells = [...grid.querySelectorAll(`.hs-kb-cell[data-lane="${CSS.escape(cell.dataset.lane || '')}"]`)];
    let index = cells.indexOf(cell);
    const step = key === 'ArrowRight' ? 1 : -1;
    for (index += step; index >= 0 && index < cells.length; index += step) {
      const first = cells[index].querySelector('.hs-kb-card');
      if (first) return first;
    }
    return null;
  }

  // ---------- columns, lanes ----------
  function columnHead(column, count) {
    const look = COLUMN_LOOK[column.key];
    const name = statusName(column.key);
    return h('div', { class: ['hs-kb-colhead', !column.dragTarget && 'is-locked'], dataset: { col: column.key }, role: 'heading', aria: { level: '2', label: t('columnLabel', { name, count }) } },
      h('span', { class: ['hs-kb-colglyph', `is-${column.key}`] }, kit.icon(look?.icon || 'dot', { size: 13 })),
      h('span', { class: 'hs-kb-colname', text: name }),
      h('span', { class: 'hs-kb-colcount', text: fmt.num(count) }),
      column.dragTarget ? null : h('span', { class: 'hs-kb-collock', title: t('lockedColumn'), aria: { label: t('lockedColumn') }, role: 'img' }, kit.icon('lock', { size: 11 })));
  }

  function cellNode(column, tasks, laneId, cap) {
    const key = `${laneId ?? ''}|${column.key}`;
    const all = expanded.has(key);
    const shown = all ? tasks : tasks.slice(0, cap);
    const list = h('div', { class: 'hs-kb-cards', role: 'list' }, ...shown.map((task) => h('div', { class: 'hs-kb-slot', role: 'listitem' }, cardNode(task, laneId))));
    const more = tasks.length - shown.length;
    const moreButton = more > 0 ? kit.button({ label: t('showMore', { count: more }), kind: 'plain', size: 'small', onClick: () => { expanded.add(key); render(view); } }) : null;
    return h('div', { class: ['hs-kb-cell', !column.dragTarget && 'is-locked', !tasks.length && 'is-empty'], dataset: { col: column.key, lane: laneId ?? '' } }, list, moreButton?.el);
  }

  function laneHead(lane, collapsed) {
    const name = lane.id === UNASSIGNED ? t('unassigned') : lane.agent;
    const toggle = h('button', { class: 'hs-kb-lanehead-btn', aria: { expanded: String(!collapsed) }, on: { click: () => view.onToggleLane?.(lane.id) } },
      kit.icon(collapsed ? 'chevron-right' : 'chevron-down', { size: 10 }),
      lane.id === UNASSIGNED ? h('span', { class: 'hs-kb-lane-none' }, kit.icon('person', { size: 12 })) : kit.monogram(lane.agent, { shape: 'circle', size: 20 }),
      h('span', { class: 'hs-kb-lanename', text: name }),
      h('span', { class: 'hs-kb-lanecount', text: t('laneCount', { count: lane.count }) }));
    return h('div', { class: ['hs-kb-lanehead', collapsed && 'is-collapsed'], dataset: { lane: lane.id } }, toggle);
  }

  function render(next) {
    view = next;
    const keepLeft = scroller.scrollLeft;
    const keepTop = scroller.scrollTop;
    const focusedId = document.activeElement?.closest?.('.hs-kb-card')?.dataset?.id || null;
    const columns = view.board?.columns || [];
    grid.style.setProperty('--kb-cols', String(Math.max(1, columns.length)));
    grid.classList.toggle('is-lanes', Boolean(view.lanes));
    const nodes = columns.map((column) => columnHead(column, column.tasks.length));
    if (view.lanes) {
      for (const lane of laneGroups(view.board, view.served || [])) {
        const collapsed = view.collapsed?.has(lane.id);
        nodes.push(laneHead(lane, collapsed));
        if (collapsed) continue;
        for (const column of columns) nodes.push(cellNode(column, lane.tasks.get(column.key) || [], lane.id, LANE_CAP));
      }
    } else {
      for (const column of columns) nodes.push(cellNode(column, column.tasks, '', FLAT_CAP));
    }
    grid.replaceChildren(...nodes);
    scroller.scrollLeft = keepLeft;
    scroller.scrollTop = keepTop;
    if (focusedId) grid.querySelector(`.hs-kb-card[data-id="${CSS.escape(focusedId)}"]`)?.focus({ preventScroll: true });
  }

  // ---------- pointer drag ----------
  function onPointerDown(event, task, node, laneId) {
    if (event.button !== 0 || event.ctrlKey || view?.readOnly) return;
    if (event.target instanceof Element && event.target.closest('button, a, input, textarea, select')) return;
    // w3check: a drag whose pointerup never arrived (released outside the window, a lost event) must not leave its
    // ghost card floating over the board when the next drag starts.
    if (drag) endDrag();
    drag = { task, node, laneId, startX: event.clientX, startY: event.clientY, pointerId: event.pointerId, started: false, over: null, ghost: null, targets: [], raf: 0, x: event.clientX, y: event.clientY };
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('keydown', onDragKey, true);
    window.addEventListener('blur', endDrag);
  }

  function beginDrag() {
    const { task, node } = drag;
    const rect = node.getBoundingClientRect();
    drag.offsetX = drag.startX - rect.left;
    drag.offsetY = drag.startY - rect.top;
    const ghost = node.cloneNode(true);
    ghost.classList.add('hs-kb-ghost');
    ghost.classList.remove('is-selected');
    ghost.removeAttribute('tabindex');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.width = `${rect.width}px`;
    const holder = h('div', { class: 'hs-ui hs-kb-ghost-layer' }, ghost);
    document.body.append(holder);
    drag.ghost = holder;
    drag.ghostCard = ghost;
    drag.started = true;
    drag.targets = validTargets(view.workflow, task.status);
    node.classList.add('is-dragging');
    el.classList.add('is-dragging');
    for (const cell of grid.querySelectorAll('.hs-kb-cell')) {
      const ok = cellAccepts(cell);
      cell.classList.toggle('is-drop-ok', ok);
      cell.classList.toggle('is-drop-no', !ok && cell.dataset.col !== task.status);
    }
    for (const head of grid.querySelectorAll('.hs-kb-colhead')) {
      head.classList.toggle('is-drop-ok', drag.targets.includes(head.dataset.col));
    }
    moveGhost();
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function cellAccepts(cell) {
    if (!drag) return false;
    if (!drag.targets.includes(cell.dataset.col)) return false;
    if (view.lanes && (cell.dataset.lane || '') !== (drag.laneId || '')) return false;
    return true;
  }

  function moveGhost() {
    if (!drag?.ghostCard) return;
    drag.ghostCard.style.transform = `translate(${Math.round(drag.x - drag.offsetX)}px, ${Math.round(drag.y - drag.offsetY)}px)`;
  }

  function hitCell(x, y) {
    const target = document.elementFromPoint(x, y);
    const cell = target?.closest?.('.hs-kb-cell');
    if (cell && grid.contains(cell)) return cell;
    const head = target?.closest?.('.hs-kb-colhead');
    if (head && grid.contains(head) && !view.lanes) return grid.querySelector(`.hs-kb-cell[data-col="${CSS.escape(head.dataset.col)}"]`);
    return null;
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.started) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < DRAG_SLOP) return;
      beginDrag();
    }
    event.preventDefault();
    moveGhost();
    const cell = hitCell(drag.x, drag.y);
    if (cell !== drag.over) {
      drag.over?.classList.remove('is-drop-over');
      drag.over = cell;
      cell?.classList.add('is-drop-over');
    }
  }

  function autoScroll() {
    if (!drag?.started) return;
    const rect = scroller.getBoundingClientRect();
    let dx = 0;
    let dy = 0;
    if (drag.x < rect.left + EDGE) dx = -Math.ceil((rect.left + EDGE - drag.x) / 4);
    else if (drag.x > rect.right - EDGE) dx = Math.ceil((drag.x - (rect.right - EDGE)) / 4);
    if (drag.y < rect.top + EDGE && drag.y > rect.top - 40) dy = -Math.ceil((rect.top + EDGE - drag.y) / 5);
    else if (drag.y > rect.bottom - EDGE) dy = Math.ceil((drag.y - (rect.bottom - EDGE)) / 5);
    if (dx || dy) {
      scroller.scrollLeft += dx;
      scroller.scrollTop += dy;
      const cell = hitCell(drag.x, drag.y);
      if (cell !== drag.over) { drag.over?.classList.remove('is-drop-over'); drag.over = cell; cell?.classList.add('is-drop-over'); }
    }
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function endDrag() {
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', onPointerCancel, true);
    window.removeEventListener('keydown', onDragKey, true);
    window.removeEventListener('blur', endDrag);
    if (!drag) return;
    cancelAnimationFrame(drag.raf);
    drag.ghost?.remove();
    drag.node?.classList.remove('is-dragging');
    el.classList.remove('is-dragging');
    for (const node of grid.querySelectorAll('.is-drop-ok, .is-drop-no, .is-drop-over')) node.classList.remove('is-drop-ok', 'is-drop-no', 'is-drop-over');
    const was = drag;
    drag = null;
    if (was.started) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      try { onDragEnd?.(); } catch { /* the page's problem */ }
    }
  }

  function onPointerUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { task, started, laneId } = drag;
    const cell = started ? hitCell(event.clientX, event.clientY) : null;
    endDrag();
    if (!started || !cell) return;
    const to = cell.dataset.col;
    if (to === task.status && (!view.lanes || (cell.dataset.lane || '') === (laneId || ''))) return;
    if (view.lanes && (cell.dataset.lane || '') !== (laneId || '')) { onRefused?.(task, to, 'lane'); return; }
    const verdict = canDrop(view.workflow, task.status, to);
    if (!verdict.ok) { if (verdict.reason !== 'same') onRefused?.(task, to, verdict.reason); return; }
    onMove?.(task, to, { lane: laneId });
  }

  function onPointerCancel(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag();
  }

  function onDragKey(event) {
    if (event.key === 'Escape' && drag?.started) {
      event.preventDefault();
      event.stopPropagation();
      endDrag();
    }
  }

  /** Swap one card in place (a heartbeat, the 30 s clock): no full redraw, focus kept. */
  function updateCard(task, now) {
    if (!view || !task) return false;
    const node = grid.querySelector(`.hs-kb-card[data-id="${CSS.escape(task.id)}"]`);
    if (!node || drag?.started) return false;
    if (now) view = { ...view, now };
    const focused = document.activeElement === node;
    const next = cardNode(task, node.dataset.lane || '');
    node.replaceWith(next);
    if (focused) next.focus({ preventScroll: true });
    return true;
  }

  return {
    el,
    scroller,
    render,
    updateCard,
    /** The clock moved: redraw only the cards whose line shows a time (running, scheduled, done). */
    refreshTimes(now, board) {
      if (!view || drag?.started) return;
      view = { ...view, now };
      for (const node of grid.querySelectorAll('.hs-kb-card[data-status="running"], .hs-kb-card[data-status="scheduled"], .hs-kb-card[data-status="done"]')) {
        const task = board?.byId?.get(node.dataset.id);
        if (task) updateCard(task);
      }
    },
    focusCard(id) { grid.querySelector(`.hs-kb-card[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: false }); },
    revealCard(id) {
      const node = grid.querySelector(`.hs-kb-card[data-id="${CSS.escape(id)}"]`);
      node?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
      return Boolean(node);
    },
    dragging: () => Boolean(drag?.started),
    dragInfo: () => (drag?.started ? { id: drag.task.id, targets: [...drag.targets], over: drag.over?.dataset?.col || null } : null),
    dispose() { endDrag(); },
  };
}
