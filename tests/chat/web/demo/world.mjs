// The small world that mock-bridge.mjs plays with: what oMLX and the chats look like. samples.mjs makes scenes of it.
//   const world = createWorld();                                   a ready oMLX, no chat
//   const talk = addTalk(world, { id, title, … }, [turn, turn]);   turn: { ask, answer, … } (see there)
import { handbookPages, leasePages, letter, notes } from './stories.mjs';

export const MODEL = 'Sample-35B-A3B-Quality-oQ4-mtp';
export const NOW = Date.now();
export const MINUTE = 60000;
export const DAY = 24 * 60 * MINUTE;


export function createWorld(change = {}) {
  const ready = {
    state: 'ready', port: 8000,
    models: [
      { id: MODEL, name: MODEL, loaded: true, loading: false, sees: true, context: 1048576, thinking: ['off', 'low', 'high', 'xhigh'] },
      { id: 'Demo-24B-4bit', name: 'Demo-24B-4bit', loaded: false, loading: false, sees: false, context: 131072, thinking: [] },
    ],
  };
  return {
    omlx: ready,
    ready,
    key: { saved: true },
    search: { tavily: { saved: false, error: null }, firecrawl: { saved: false, error: null } },
    prefs: { model: MODEL, thinking: 'low', textSize: 15, language: 'en-US', voice: '', rate: 0.5, searchFirst: 'tavily' },
    voice: {
      can: 'yes', listening: null, language: 'en-US', languages: [{ id: 'en-US', state: 'ready' }, { id: 'de-DE', state: 'load' }, { id: 'uk-UA', state: 'no' }],
      reading: null, voices: [{ id: 'com.apple.voice.compact.en-US.Samantha', name: 'Samantha', language: 'en-US', good: false }, { id: 'com.apple.voice.premium.en-US.Ava', name: 'Ava', language: 'en-US', good: true }],
    },
    talks: {},
    pages: { 'Studio lease 2027.pdf': leasePages, 'Handbook.pdf': handbookPages, 'Questions.txt': [notes], 'Letter to the landlord.docx': [letter] },
    picture: drawPicture,
    ...change,
  };
}

export const file = (chat, n, name, kind, change = {}) => {
  const pages = { 'Studio lease 2027.pdf': 24, 'Handbook.pdf': 240, 'Old contract.pdf': 12 }[name] ?? 0;
  return { id: `f-${chat.slice(2)}-${n}`, chat, n, name, kind, size: 412300, state: 'ready', pages, done: pages || 1, noText: 0, fits: pages || 1, sent: true, kept: true, out: false, ...change };
};

/**
 * Adds a chat and gives it back: { chat, tree, leaf, files, sources, live, … } as the stand-in keeps it.
 * turn: { ask, files, answer, thinking, end, error, detail, steps, given, sources, how, model, instead } · `answer` undefined: only a question ·
 *       `instead: true`: a new version of the last answer · `insteadAsk: true`: a new version of the last question
 */
export function addTalk(world, { id, title, files = [], sources = [], age = 0, live, firstKept = null, fill, draft = '', ...more }, turns = []) {
  const tree = [];
  let leaf = null;
  let count = 0;
  const short = id.slice(2);
  const at = NOW - age;
  for (const turn of turns) {
    count += 1;
    const time = at - (turns.length - count) * 3 * MINUTE;
    const last = tree.findLast((node) => node.message.role === 'user');
    let parent = last?.message.id;
    if (!turn.instead) {
      const question = { id: `m-${short}-${count}q`, role: 'user', at: time, text: turn.ask, files: (turn.files ?? []).map((entry) => ({ id: entry.id, from: entry.pages && 1, to: entry.fits && entry.pages && entry.fits, of: entry.pages })) };
      tree.push({ message: question, parent: turn.insteadAsk ? last.parent : leaf });
      leaf = question.id;
      parent = question.id;
    }
    if (turn.answer === undefined) continue;
    const running = turn.end === undefined && live?.message === `m-${short}-${count}a`;
    const message = {
      id: `m-${short}-${count}a`, role: 'model', at: time + 2000, text: turn.answer, thinking: turn.thinking ?? '', thinkMs: turn.thinking ? 12000 : 0, ms: running ? 0 : 15400,
      model: turn.model ?? MODEL, ...(running ? {} : { end: turn.end ?? 'done' }), ...(turn.error ? { error: turn.error } : {}), ...(turn.detail ? { detail: turn.detail } : {}),
      steps: turn.steps ?? [], given: turn.given ?? files.filter((entry) => entry.sent && entry.kept && entry.kind !== 'picture').map((entry) => ({ n: entry.n, file: entry.id, name: entry.name, pages: entry.pages, from: entry.pages && 1, to: entry.pages && entry.fits })),
      sources: turn.sources ?? [], how: turn.how ?? 'same',
    };
    tree.push({ message, parent });
    leaf = message.id;
  }
  const talk = {
    chat: {
      id, title, pinned: false, empty: !tree.length, temporary: false, model: MODEL, thinking: 'low', web: false, created: at - DAY, updated: at, phase: live?.phase ?? 'idle', unread: false,
      files: files.filter((entry) => entry.kind !== 'picture').length, pictures: files.filter((entry) => entry.kind === 'picture').length, memory: tree.length ? { used: 17200, max: 131072 } : null, ...more,
    },
    tree, leaf, files, sources, firstKept, draft,
    live: { chat: id, phase: 'idle', since: NOW, message: null, read: null, quiet: false, research: false, speed: null, ...live },
    fill: fill ?? [...files.filter((entry) => entry.kept).map((entry) => ({ kind: 'file', file: entry.id, size: Math.max(300, entry.fits * 590) })), ...(tree.length ? [{ kind: 'talk', size: 1900 }] : []), { kind: 'fixed', size: 1200 }],
  };
  world.talks[id] = talk;
  return talk;
}

// ---------- pictures ----------
/** A grey dot, for tests without a page. */
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mM8c+bMfwAGiAL+M0B1NwAAAABJRU5ErkJggg==';
/** Draws a page as a PDF would look, with its text and the places of the passage, or a photo of a kitchen. */
function drawPicture(entry, page, text, passage, small) {
  if (typeof document === 'undefined') return { mime: 'image/png', base64: DOT, w: 1, h: 1, marks: [] };
  const canvas = document.createElement('canvas');
  const pen = canvas.getContext('2d');
  const done = (marks) => ({ mime: 'image/jpeg', base64: canvas.toDataURL('image/jpeg', 0.85).split(',')[1], w: canvas.width, h: canvas.height, marks });
  if (entry.kind === 'picture') {
    [canvas.width, canvas.height] = small ? [320, 240] : [1600, 1200];
    pen.scale(canvas.width / 320, canvas.height / 240);
    for (const [colour, ...box] of [['#d9d2c3', 0, 0, 320, 240], ['#9db4c0', 200, 30, 80, 70], ['#6b705c', 0, 150, 320, 90], ['#f2efe6', 20, 110, 150, 45], ['#3a3a3a', 40, 100, 50, 10], ['#c0694e', 110, 88, 24, 22]]) { pen.fillStyle = colour; pen.fillRect(...box); }
    return done([]);
  }
  [canvas.width, canvas.height] = [1100, 1424];
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, 1100, 1424);
  pen.fillStyle = '#1d1d1f';
  const marks = [];
  let y = 150;
  let at = 0;
  text.split('\n').forEach((line, i) => {
    pen.font = i ? '24px Georgia, serif' : 'bold 30px Georgia, serif';
    let row = '';
    const put = () => {
      if (passage && at < passage[0] + passage[1] && at + row.trimEnd().length > passage[0]) marks.push([115 / 1100, (y - 26) / 1424, (pen.measureText(row).width + 10) / 1100, 36 / 1424]);
      pen.fillText(row, 120, y);
      at += row.length;
      row = '';
      y += 38;
    };
    for (const word of line.split(/(?<= )/)) { if (pen.measureText(row + word).width > 860) put(); row += word; }
    put();
    at += 1;
    y += i ? 6 : 20;
  });
  pen.font = '20px Georgia, serif';
  pen.fillStyle = '#6e6e73';
  pen.fillText(String(page), 540, 1360);
  return done(marks.slice(0, 40));
}
