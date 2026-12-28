// Capiz › Code: small pure helpers over the shapes of CODE-PLAN.md 7.3 (no DOM, no bridge; tested in node).
// The page's views share them, so "what is set up", "which request is running" and "is it busy" mean the same everywhere.

export const PHASES = Object.freeze(['asleep', 'starting', 'idle', 'saving', 'working', 'waiting', 'stopping', 'wrapping', 'restoring', 'broken']);
export const MODES = Object.freeze(['ask-first', 'ask-commands', 'full-speed']);
export const TABS = Object.freeze(['preview', 'changes', 'checks', 'history']);

const BUSY = new Set(['starting', 'saving', 'working', 'waiting', 'stopping', 'wrapping', 'restoring']);

/** A request (or a going back) is under way: the page shows the live card and Stop where the plan allows it. */
export const isBusy = (phase) => BUSY.has(phase);
/** Stop does something in this phase (plan, section 5). */
export const canStop = (phase) => phase === 'starting' || phase === 'saving' || phase === 'working' || phase === 'waiting';
/** What is typed now goes to the running request (as "after this step" or "now") instead of starting a new one. */
export const isSteering = (phase) => phase === 'working' || phase === 'waiting';
/** The request with the number `n` is the one that is running. */
export const isRunning = (open, n) => Boolean(open?.session) && isBusy(open.session.phase) && open.session.phase !== 'restoring' && n === lastRequest(open.items);

/** The state's tone and the name of its text in strings-page.mjs. */
export function statusOf(open) {
  const phase = open?.session?.phase || 'asleep';
  switch (phase) {
    case 'starting': return { tone: 'accent', live: true, key: 'phaseStarting' };
    case 'saving': return { tone: 'accent', live: true, key: 'phaseSaving' };
    case 'working': return { tone: 'accent', live: true, key: open.session.background ? 'phaseBackground' : 'phaseWorking' };
    case 'waiting': return { tone: 'warn', live: false, key: 'phaseWaiting' };
    case 'stopping': return { tone: 'accent', live: true, key: 'phaseStopping' };
    case 'wrapping': return { tone: 'accent', live: true, key: 'phaseWrapping' };
    case 'restoring': return { tone: 'accent', live: true, key: 'phaseRestoring' };
    case 'broken': return { tone: 'danger', live: false, key: 'phaseBroken' };
    default: return { tone: 'ok', live: false, key: 'phaseReady' };
  }
}

/**
 * What is still missing before the first request: null when all is there, else
 * { step: 'omp' | 'omlx' | 'key' | 'model', done: ['omp', …] } with the steps in their order.
 */
// oh-my-pi also counts as there while a newer one is looked for or loaded, or when that did not work: the old one goes on.
// Capiz's own oMLX (`own`) has a key that only Capiz knows, so nobody is ever asked for it. Another engine (`other`) gets none from Capiz at all.
export const SETUP_STEPS = Object.freeze(['omp', 'omlx', 'key', 'model']);
export function setupOf({ omp, omlx, key, prefs } = {}) {
  const models = Array.isArray(omlx?.models) ? omlx.models : [];
  const reached = omlx?.state === 'ready' || omlx?.state === 'loading';
  const asksKey = omlx?.own !== true && !omlx?.other && (omlx?.state === 'needs-key' || omlx?.state === 'bad-key');
  const have = {
    omp: omp?.state === 'ready' || (Boolean(omp?.version) && omp.state !== 'none'),
    omlx: reached || asksKey,
    key: reached || (asksKey ? false : Boolean(key?.saved)),
    model: reached && models.some((model) => model.id === prefs?.model),
  };
  const step = SETUP_STEPS.find((id) => !have[id]);
  return step ? { step, done: SETUP_STEPS.filter((id) => have[id]) } : null;
}

/** The highest request number in a list of items (0 when there is none). Items come in order, so the end is enough. */
export function lastRequest(items) {
  for (let i = (items?.length || 0) - 1; i >= 0; i -= 1) if (Number.isFinite(items[i].request)) return items[i].request;
  return 0;
}

/**
 * The items by request, oldest first: [{ request, first, items, result, gone }]. `first` is the message that started it
 * (null for a goal), `result` its result item, `gone` when it was set back. One pass, 10,000 items take a few milliseconds.
 */
export function byRequest(items) {
  const groups = [];
  let group = null;
  for (const item of items || []) {
    if (!group || (Number.isFinite(item.request) && item.request !== group.request)) {
      group = { request: item.request, first: null, items: [], result: null, gone: Boolean(item.gone) };
      groups.push(group);
    }
    if (item.kind === 'user' && !group.first) group.first = item;
    if (item.kind === 'result') group.result = item;
    group.items.push(item);
  }
  return groups;
}

/** The result item of request `n`, or the newest one when `n` is not given. */
export function resultOf(items, n = null) {
  for (let i = (items?.length || 0) - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.kind === 'result' && (n === null || item.request === n)) return item;
  }
  return null;
}

/** { ok, look, skipped, running, total } of a list of checks. */
export function countChecks(checks) {
  const count = { ok: 0, look: 0, skipped: 0, running: 0, total: 0 };
  for (const check of checks || []) { if (check.state in count) count[check.state] += 1; count.total += 1; }
  return count;
}

/** The to-dos as one flat list with the phase's name: { list: [{ text, state, group }], done, total, now }. Dropped ones do not count. */
export function todosOf(live) {
  const list = (live?.todos || []).flatMap((group) => (group.tasks || []).map((task) => ({ ...task, group: group.name || '' })));
  const counted = list.filter((task) => task.state !== 'dropped');
  return { list, done: counted.filter((task) => task.state === 'done').length, total: counted.length, now: list.find((task) => task.state === 'now') || null };
}

/** Sessions, the ones that need the person first, then by last use. */
export function sortSessions(sessions) {
  return [...(sessions || [])].sort((a, b) => Number(b.asks > 0) - Number(a.asks > 0) || b.updated - a.updated);
}

/** Whether the chosen model can look at pictures. */
export function seesPictures(omlx, model) {
  return Boolean((omlx?.models || []).find((entry) => entry.id === model)?.sees);
}

/** Known by the names that omp gives them; every other one is shown as omp writes it. */
const PROVIDERS = new Map([['openai', 'OpenAI'], ['openai-codex', 'OpenAI'], ['anthropic', 'Anthropic'], ['google', 'Google'], ['google-vertex', 'Google'], ['openrouter', 'OpenRouter'], ['github-copilot', 'GitHub Copilot']]);
/** `session.cloud` ("provider/model") in its two parts. The model's own name can have more slashes in it. */
export function cloudOf(text) {
  const [provider, ...model] = String(text || '').split('/');
  return { provider: PROVIDERS.get(provider) ?? provider, model: model.join('/') || provider };
}

/** The first line of a request, short enough for a list or a title. */
export function shortText(text, max = 80) {
  const line = String(text || '').trim().split('\n', 1)[0].trim();
  const chars = Array.from(line);
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : line;
}

/**
 * What the "Code" row of the sidebar shows: open questions as a number, else a dot for finished work not looked at yet.
 * Capiz itself knows what was looked at: the conversation that the page watches, while Capiz is in front.
 */
export const badgeOf = (state) => ({ asks: state.asks.length, unread: state.sessions.filter((session) => session.unread).length });

/**
 * A diff as rows for the page: [{ kind: 'add' | 'del' | 'gap' | '', line, text }]. Reads the output of `diff -u`; a text
 * without its headers (what the agent wants to write, before it is done) keeps its + and - lines, without numbers.
 */
export function diffRows(text, max = 2000) {
  const lines = String(text || '').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const rows = [];
  let before = null;
  let after = null;
  for (let i = 0; i < lines.length && rows.length < max; i += 1) {
    const line = lines[i];
    if (before === null && (line.startsWith('--- ') && (lines[i + 1] || '').startsWith('+++ '))) { i += 1; continue; }
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (head) {
      if (rows.length) rows.push({ kind: 'gap', line: null, text: '' });
      before = Number(head[1]);
      after = Number(head[2]);
      continue;
    }
    if (line.startsWith('\\ ')) continue;                       // "\ No newline at end of file"
    if (line.startsWith('+')) rows.push({ kind: 'add', line: after, text: line.slice(1) });
    else if (line.startsWith('-')) rows.push({ kind: 'del', line: before, text: line.slice(1) });
    else rows.push({ kind: '', line: after, text: line.startsWith(' ') ? line.slice(1) : line });
    if (after !== null && !line.startsWith('-')) after += 1;
    if (before !== null && !line.startsWith('+')) before += 1;
  }
  return rows;
}
