// Capiz › Kanban: the live event socket (market-plugins-kanban §5.5; DESIGN §6.8).
//   WS /api/plugins/kanban/events?board=<slug>&since=<cursor>&profile=<agent>
//   - The native bridge (WebSocketBridge + GatewayAuth.authorizeSocket) adds the native-http ticket as the
//     X-Hermes-Gateway-Ticket header for /api/plugins/* sockets; the page never sees a ticket.
//   - Hermes sends {"events":[{id, task_id, run_id, kind, payload, created_at}], "cursor": N} only when rows exist; no
//     keepalive; client messages are ignored, so Capiz never sends any (the read-only guard refuses them anyway).
//   - The board is pinned at the handshake: a new socket per board. No `since` = start at the tail; `since=N` replays
//     id > N in pages of 200 (plugin_api.py 1792-1806, 1891-1936). Unknown or archived board / plugin off → 1008.
// Pure parts (cursor rules, kind policy, frame planning) are exported for node tests; the client takes its WebSocket
// constructor and timers as arguments so it runs without a DOM.

/** What a kind of event means for the page. board: re-read the board; drawer: re-read an open card; notify: tone. */
export const KIND_POLICY = Object.freeze({
  heartbeat: { board: false, drawer: false, notify: null, patch: 'heartbeat' },
  completed: { board: true, drawer: true, notify: 'success' },
  blocked: { board: true, drawer: true, notify: 'warning' },
  block_loop_detected: { board: true, drawer: true, notify: 'warning' },
  crashed: { board: true, drawer: true, notify: 'error' },
  gave_up: { board: true, drawer: true, notify: 'error' },
  timed_out: { board: true, drawer: true, notify: 'warning' },
});

/** Notifications that a person's own move can cause (Capiz already told them): not repeated for 8 s. */
export const OWN_SUPPRESSED = Object.freeze(new Set(['completed', 'blocked', 'block_loop_detected']));
export const OWN_WINDOW_MS = 8_000;

/** The policy for one event kind; unknown kinds refresh the board and an open card, quietly. */
export function eventPolicy(kind) {
  const policy = KIND_POLICY[String(kind || '')];
  return policy ? { patch: null, ...policy } : { board: true, drawer: true, notify: null, patch: null };
}

function eventId(event) {
  const id = Number(event?.id);
  return Number.isFinite(id) ? id : null;
}

/** The highest event id seen: max(current, frame.cursor, every event id). null stays null until something arrives. */
export function nextCursor(current, frame) {
  let best = Number.isFinite(Number(current)) && current !== null ? Number(current) : null;
  const consider = (value) => {
    const n = Number(value);
    if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return;
    if (best === null || n > best) best = n;
  };
  consider(frame?.cursor);
  for (const event of Array.isArray(frame?.events) ? frame.events : []) consider(event?.id);
  return best;
}

/** Events newer than the cursor (a replay after a reconnect can repeat rows), in id order. */
export function freshEvents(cursor, events) {
  const floor = cursor === null || cursor === undefined || !Number.isFinite(Number(cursor)) ? -Infinity : Number(cursor);
  return (Array.isArray(events) ? events : [])
    .filter((event) => event && typeof event === 'object' && eventId(event) !== null && eventId(event) > floor)
    .sort((a, b) => eventId(a) - eventId(b));
}

/**
 * The cursor to use after a board read: when the socket is not live we dial from the board's latest id; when it is
 * live we keep our own (frames may be newer than the read), unless the board's latest id is below the cursor we
 * already held when the read was SENT (`sentCursor`): then Hermes' DB was replaced and our cursor would skip
 * everything, so reconnect from the board's id. A frame that arrived while the read was in flight (latest between
 * sentCursor and current) is the normal race, not a reset. → { cursor, reconnect }
 */
export function cursorAfterBoard(current, latestEventId, { live = false, sentCursor } = {}) {
  const latest = Number.isFinite(Number(latestEventId)) && latestEventId !== null ? Number(latestEventId) : null;
  if (latest === null) return { cursor: current ?? null, reconnect: false };
  if (!live || current === null || current === undefined) return { cursor: latest, reconnect: false };
  const floor = sentCursor === undefined || sentCursor === null || !Number.isFinite(Number(sentCursor)) ? Number(current) : Number(sentCursor);
  if (latest < floor) return { cursor: latest, reconnect: true };
  return { cursor: Number(current), reconnect: false };
}

/** Parse one socket message; anything that is not an {events:[…]} object is ignored (null). */
export function parseFrame(data) {
  if (typeof data !== 'string' || !data) return null;
  let value;
  try { value = JSON.parse(data); } catch { return null; }
  if (!value || typeof value !== 'object' || !Array.isArray(value.events)) return null;
  return value;
}

/** The socket URL on the gateway listener (http(s) origin → ws(s)); since omitted when there is no cursor yet. */
export function socketUrl(listener, { board, since, profile } = {}) {
  const origin = String(listener || '').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(origin)) return '';
  const params = new URLSearchParams();
  if (board) params.set('board', String(board));
  if (since !== null && since !== undefined && Number.isFinite(Number(since))) params.set('since', String(Math.max(0, Math.floor(Number(since)))));
  if (profile) params.set('profile', String(profile));
  const query = params.toString();
  return `${origin.replace(/^http/i, 'ws')}/api/plugins/kanban/events${query ? `?${query}` : ''}`;
}

/** Back-off before reconnect attempt n (1-based): 1, 2, 5, 10, 20, then 30 s. */
export function reconnectDelay(attempt) {
  const steps = [1000, 2000, 5000, 10_000, 20_000];
  const n = Math.max(1, Math.floor(Number(attempt) || 1));
  return n <= steps.length ? steps[n - 1] : 30_000;
}

/**
 * planFrame(events, { openTaskId, own: Map<taskId, ms>, now }) → { refreshBoard, refreshDrawer, heartbeats: [{ taskId, at }],
 * notifications: [{ kind, tone, taskId, eventId }] }. `events` are the fresh ones (see freshEvents).
 * One notification per (card, kind) per frame; a kind the person's own move causes is skipped for OWN_WINDOW_MS.
 */
export function planFrame(events, { openTaskId = null, own = null, now = Date.now() } = {}) {
  const out = { refreshBoard: false, refreshDrawer: false, heartbeats: [], notifications: [] };
  const seen = new Set();
  for (const event of Array.isArray(events) ? events : []) {
    const kind = String(event?.kind || '');
    const taskId = event?.task_id ? String(event.task_id) : null;
    const policy = eventPolicy(kind);
    if (policy.board) out.refreshBoard = true;
    if (taskId && openTaskId && taskId === openTaskId && (policy.drawer || policy.patch === 'heartbeat')) out.refreshDrawer = true;
    if (policy.patch === 'heartbeat' && taskId) {
      const at = Number(event?.created_at);
      out.heartbeats.push({ taskId, at: Number.isFinite(at) ? at : Math.floor(now / 1000) });
    }
    if (!policy.notify || !taskId) continue;
    const ownAt = own instanceof Map ? own.get(taskId) : undefined;
    if (OWN_SUPPRESSED.has(kind) && Number.isFinite(ownAt) && now - ownAt < OWN_WINDOW_MS) continue;
    const key = `${taskId}:${kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.notifications.push({ kind, tone: policy.notify, taskId, eventId: eventId(event) });
  }
  return out;
}

/**
 * createEventClient({ WebSocketImpl, urlFor, onEvents, onStatus, timers, openTimeoutMs }) → client.
 *   urlFor({ board, profile, since }) → string ('' = cannot dial now: treated as a failed attempt).
 *   onEvents(fresh, { cursor }) — only fresh events, cursor already advanced.
 *   onStatus(status, info) — 'connecting' | 'live' | 'retrying' | 'closed' | 'idle'; info: { code, reason, attempt }.
 * client: connect({ board, profile, since }), close(), reconnectNow(), status(), cursor(), setCursor(n), target().
 * Close codes: our own close is quiet; 1008 (and 4403) are final ('closed', the page decides why); anything else
 * (1006 failed handshake, 1011, 1012 restart, dropped link) retries with back-off from the last cursor.
 */
export function createEventClient({ WebSocketImpl, urlFor, onEvents = () => {}, onStatus = () => {}, timers = globalThis, openTimeoutMs = 10_000 } = {}) {
  let socket = null;
  let target = null;           // { board, profile }
  let cursor = null;
  let status = 'idle';
  let attempt = 0;
  let retryTimer = 0;
  let openTimer = 0;
  let generation = 0;

  const setStatus = (next, info = {}) => {
    status = next;
    try { onStatus(next, { attempt, ...info }); } catch { /* the page's problem */ }
  };

  function clearTimers() {
    if (retryTimer) timers.clearTimeout(retryTimer);
    if (openTimer) timers.clearTimeout(openTimer);
    retryTimer = 0;
    openTimer = 0;
  }

  function drop() {
    const old = socket;
    socket = null;
    if (!old) return;
    old.onopen = old.onmessage = old.onerror = old.onclose = null;
    try { if (old.readyState === 0 || old.readyState === 1) old.close(1000, 'studio'); } catch { /* already gone */ }
  }

  function scheduleRetry(info) {
    attempt += 1;
    setStatus('retrying', info);
    const mine = generation;
    retryTimer = timers.setTimeout(() => { retryTimer = 0; if (mine === generation) dial(); }, reconnectDelay(attempt));
  }

  function dial() {
    if (!target) return;
    clearTimers();
    drop();
    const mine = ++generation;
    const url = urlFor({ ...target, since: cursor });
    if (!url || typeof WebSocketImpl !== 'function') { scheduleRetry({ code: 0, reason: 'no_listener' }); return; }
    setStatus('connecting');
    let ws;
    try { ws = new WebSocketImpl(url); } catch { scheduleRetry({ code: 0, reason: 'open_failed' }); return; }
    socket = ws;
    openTimer = timers.setTimeout(() => {
      openTimer = 0;
      if (mine !== generation || ws.readyState === 1) return;
      drop();
      scheduleRetry({ code: 0, reason: 'open_timeout' });
    }, openTimeoutMs);
    ws.onopen = () => {
      if (mine !== generation) return;
      if (openTimer) { timers.clearTimeout(openTimer); openTimer = 0; }
      attempt = 0;
      setStatus('live');
    };
    ws.onmessage = (message) => {
      if (mine !== generation) return;
      const frame = parseFrame(message?.data);
      if (!frame) return;
      const fresh = freshEvents(cursor, frame.events);
      cursor = nextCursor(cursor, frame);
      if (fresh.length) {
        try { onEvents(fresh, { cursor }); } catch { /* the page's problem */ }
      }
    };
    ws.onerror = () => { /* a close always follows */ };
    ws.onclose = (event) => {
      if (mine !== generation) return;
      socket = null;
      if (openTimer) { timers.clearTimeout(openTimer); openTimer = 0; }
      const code = Number(event?.code) || 1006;
      const reason = String(event?.reason || '');
      if (code === 1008 || code === 4403) { setStatus('closed', { code, reason }); return; }
      scheduleRetry({ code, reason });
    };
  }

  return {
    connect({ board, profile, since } = {}) {
      target = { board: board || '', profile: profile || '' };
      if (since !== undefined) cursor = since === null ? null : Number(since);
      attempt = 0;
      dial();
    },
    close() {
      generation += 1;
      clearTimers();
      drop();
      target = null;
      attempt = 0;
      setStatus('idle');
    },
    reconnectNow() {
      if (!target) return;
      attempt = 0;
      dial();
    },
    status: () => status,
    cursor: () => cursor,
    setCursor(value) { cursor = value === null || value === undefined ? null : Number(value); },
    target: () => (target ? { ...target } : null),
  };
}
