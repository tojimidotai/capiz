// Capiz › Routines: schedule maths (pure; no DOM, no gateway). DESIGN §6.7, routines-agents §2.3.
//   - the editor's builder (Once, Hourly, Daily, Weekdays, Weekly, Monthly, Custom) ↔ the `schedule` string Hermes takes;
//   - a stored schedule ({kind: cron|interval|once, expr|minutes|run_at, display}) → the builder, for editing;
//   - a humaniser ("Weekdays at 08:00", "Every 2 hours", "Once on Dec 24 at 09:00"); expressions it can't put in words
//     come back as { mono: true } and the page shows them in monospace;
//   - next-run previews: 5-field cron (Vixie day rules, names, steps, ranges; the same rules as Hermes' croniter),
//     intervals and one-shots, in a given IANA zone (default: this Mac's).
// Strings come from the page's translator (t), dates and times from Intl, so tests can run in node.

export const BUILDER_KINDS = Object.freeze(['once', 'hourly', 'daily', 'weekdays', 'weekly', 'monthly', 'custom']);

const MONTH_NAMES = Object.freeze({ jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 });
const DOW_NAMES = Object.freeze({ sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 });
/** Weekday order for the weekly builder's buttons (Monday first, like a Mac calendar week in most locales). */
export const WEEK_ORDER = Object.freeze([1, 2, 3, 4, 5, 6, 0]);

const pad2 = (n) => String(n).padStart(2, '0');

// ---------------------------------------------------------------------------------------------------------------
// Clock and calendar helpers

/** "HH:MM" (24 h) → { h, m }, or null. */
export function parseClock(text) {
  const match = /^\s*([01]?\d|2[0-3]):([0-5]\d)\s*$/.exec(String(text ?? ''));
  return match ? { h: Number(match[1]), m: Number(match[2]) } : null;
}

/** { h, m } → "HH:MM". */
export function clockText(h, m) {
  return `${pad2(Number(h) || 0)}:${pad2(Number(m) || 0)}`;
}

/** "YYYY-MM-DD" → { y, mo, d } (a real calendar day), or null. */
export function parseDate(text) {
  const match = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(String(text ?? ''));
  if (!match) return null;
  const y = Number(match[1]);
  const mo = Number(match[2]);
  const d = Number(match[3]);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  return { y, mo, d };
}

/** This Mac's IANA zone (or undefined when Intl can't say). */
export function localZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
}

/** True for a time zone name Intl accepts (an IANA key such as Europe/Berlin). */
export function isValidZone(name) {
  const value = String(name ?? '').trim();
  if (!value) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const partsCache = new Map();
function partsFormatter(zone) {
  const key = zone || '';
  let formatter = partsCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      ...(zone ? { timeZone: zone } : {}),
      hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    partsCache.set(key, formatter);
  }
  return formatter;
}

/** Wall-clock parts of an instant in a zone: { y, mo, d, h, mi, s, dow }. */
export function zoneParts(ms, zone) {
  const parts = {};
  for (const part of partsFormatter(zone).formatToParts(new Date(ms))) parts[part.type] = part.value;
  const y = Number(parts.year);
  const mo = Number(parts.month);
  const d = Number(parts.day);
  const h = Number(parts.hour) % 24;
  return { y, mo, d, h, mi: Number(parts.minute), s: Number(parts.second), dow: new Date(Date.UTC(y, mo - 1, d)).getUTCDay() };
}

function zoneOffset(ms, zone) {
  const p = zoneParts(ms, zone);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** The instant of a wall-clock time in a zone (a time skipped by a DST change moves forward, as clocks do). */
export function wallToMs(y, mo, d, h, mi, zone) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let ms = guess - zoneOffset(guess, zone);
  const again = guess - zoneOffset(ms, zone);
  if (again !== ms) ms = again;
  return ms;
}

/** Today's date in a zone as "YYYY-MM-DD", plus `addDays`. */
export function dateInZone(ms, zone, addDays = 0) {
  const p = zoneParts(ms, zone);
  const day = new Date(Date.UTC(p.y, p.mo - 1, p.d + addDays));
  return `${day.getUTCFullYear()}-${pad2(day.getUTCMonth() + 1)}-${pad2(day.getUTCDate())}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Cron (5 fields; a 6th field is ignored like croniter's seconds column is not used by Hermes' builder)

function cronNumber(text, names) {
  const key = String(text).toLowerCase();
  if (/^\d+$/.test(key)) return Number(key);
  if (names && Object.prototype.hasOwnProperty.call(names, key)) return names[key];
  return Number.NaN;
}

function cronField(field, lo, hi, names) {
  const out = new Set();
  for (const raw of String(field).toLowerCase().split(',')) {
    if (!raw) return null;
    let part = raw;
    let step = 1;
    if (part.includes('/')) {
      const [base, stepText] = part.split('/');
      if (!/^\d+$/.test(stepText || '') || Number(stepText) < 1) return null;
      step = Number(stepText);
      part = base;
    }
    let a;
    let b;
    if (part === '*') { a = lo; b = hi; }
    else if (part.includes('-')) {
      const [x, y] = part.split('-');
      a = cronNumber(x, names);
      b = cronNumber(y, names);
    } else {
      a = cronNumber(part, names);
      b = step > 1 ? hi : a;
    }
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < lo || b > hi || a > b) return null;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}

/** A parsed 5-field cron expression, or null when Hermes would refuse it. */
export function parseCron(expr) {
  const parts = String(expr ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 5 && parts.length !== 6) return null;
  const [mi, h, dom, mon, dow] = parts;
  const minute = cronField(mi, 0, 59);
  const hour = cronField(h, 0, 23);
  const day = cronField(dom, 1, 31);
  const month = cronField(mon, 1, 12, MONTH_NAMES);
  const weekRaw = cronField(dow, 0, 7, DOW_NAMES);
  if (!minute || !hour || !day || !month || !weekRaw) return null;
  const week = new Set([...weekRaw].map((v) => v % 7));
  return { minute, hour, day, month, week, dayAny: dom.startsWith('*'), weekAny: dow.startsWith('*'), fields: parts.slice(0, 5) };
}

/** The next `count` cron matches strictly after `from`, in `zone` (Vixie rule: day-of-month OR day-of-week when both are set). */
export function nextCronRuns(expr, { from = Date.now(), count = 3, zone } = {}) {
  const cron = typeof expr === 'object' && expr?.minute ? expr : parseCron(expr);
  if (!cron) return [];
  const out = [];
  const start = Math.floor(from / 60_000) * 60_000 + 60_000;
  const s = zoneParts(start, zone);
  const hours = [...cron.hour].sort((a, b) => a - b);
  const minutes = [...cron.minute].sort((a, b) => a - b);
  for (let k = 0; k < 366 * 6 && out.length < count; k += 1) {
    const day = new Date(Date.UTC(s.y, s.mo - 1, s.d + k));
    const y = day.getUTCFullYear();
    const mo = day.getUTCMonth() + 1;
    const d = day.getUTCDate();
    if (!cron.month.has(mo)) continue;
    const domOk = cron.day.has(d);
    const dowOk = cron.week.has(day.getUTCDay());
    const ok = (cron.dayAny || cron.weekAny) ? (domOk && dowOk) : (domOk || dowOk);
    if (!ok) continue;
    for (const hh of hours) {
      if (k === 0 && hh < s.h) continue;
      for (const mm of minutes) {
        if (k === 0 && hh === s.h && mm < s.mi) continue;
        const ms = wallToMs(y, mo, d, hh, mm, zone);
        if (ms > from && (!out.length || ms > out[out.length - 1])) out.push(ms);
        if (out.length >= count) return out;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Durations and the Custom field

const DURATION_RE = /^(\d*)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/;

/** Minutes in "30m", "2h", "1d", "hour" (Hermes' duration grammar), or null. */
export function parseDuration(text) {
  const match = DURATION_RE.exec(String(text ?? '').trim().toLowerCase());
  if (!match) return null;
  const n = match[1] ? Number(match[1]) : 1;
  if (!n) return null;
  return n * ({ m: 1, h: 60, d: 1440 })[match[2][0]];
}

/**
 * What a Custom entry means, when Capiz can tell: { kind:'cron', expr } | { kind:'interval', minutes } |
 * { kind:'delay', minutes } ("in 30m", a one-shot) | null (natural phrases and anything else: Hermes checks on save).
 */
export function parseCustom(text) {
  const value = String(text ?? '').trim();
  if (!value) return null;
  const low = value.toLowerCase();
  if (low.startsWith('in ')) {
    const minutes = parseDuration(low.slice(3));
    return minutes ? { kind: 'delay', minutes } : null;
  }
  if (low.startsWith('every ')) {
    const minutes = parseDuration(low.slice(6));
    return minutes ? { kind: 'interval', minutes } : null;
  }
  const parts = value.split(/\s+/);
  if (parts.length >= 5 && parts.slice(0, 5).every((part) => /^[A-Za-z\d*\-,/]+$/.test(part))) {
    return parseCron(value) ? { kind: 'cron', expr: value } : null;
  }
  const minutes = parseDuration(low);
  return minutes ? { kind: 'interval', minutes } : null;
}

/** "every 2h"-style text for an interval in minutes (how an interval shows in the Custom field). */
export function intervalText(minutes) {
  const n = Number(minutes) || 0;
  if (n > 0 && n % 1440 === 0) return `every ${n / 1440}d`;
  if (n > 0 && n % 60 === 0) return `every ${n / 60}h`;
  return `every ${n}m`;
}

// ---------------------------------------------------------------------------------------------------------------
// The builder

/** A fresh builder: daily at 08:00; Once defaults to tomorrow at the same time. */
export function defaultBuilder({ now = Date.now(), zone } = {}) {
  return { kind: 'daily', time: '08:00', minute: 0, days: [1], dom: 1, date: dateInZone(now, zone, 1), custom: '' };
}

function normDays(days) {
  return [...new Set((Array.isArray(days) ? days : []).map((d) => Number(d) % 7).filter((d) => Number.isInteger(d) && d >= 0))].sort((a, b) => a - b);
}

/** What the builder sends as `schedule` ('' when a required part is missing). */
export function builderToSchedule(builder) {
  const b = builder || {};
  const clock = parseClock(b.time);
  switch (b.kind) {
    case 'once': {
      const date = parseDate(b.date);
      return date && clock ? `${date.y}-${pad2(date.mo)}-${pad2(date.d)}T${clockText(clock.h, clock.m)}` : '';
    }
    case 'hourly': {
      const minute = Number(b.minute);
      return Number.isInteger(minute) && minute >= 0 && minute <= 59 ? `${minute} * * * *` : '';
    }
    case 'daily': return clock ? `${clock.m} ${clock.h} * * *` : '';
    case 'weekdays': return clock ? `${clock.m} ${clock.h} * * 1-5` : '';
    case 'weekly': {
      const days = normDays(b.days);
      return clock && days.length ? `${clock.m} ${clock.h} * * ${days.join(',')}` : '';
    }
    case 'monthly': {
      const dom = Number(b.dom);
      return clock && Number.isInteger(dom) && dom >= 1 && dom <= 31 ? `${clock.m} ${clock.h} ${dom} * *` : '';
    }
    case 'custom': return String(b.custom ?? '').trim();
    default: return '';
  }
}

/**
 * The first problem with a builder, or null: { field: 'time'|'date'|'days'|'dom'|'minute'|'custom', code } with codes
 * 'time', 'date', 'past', 'days', 'dom', 'minute', 'empty'. `now`/`zone` check a one-shot is not in the past.
 */
export function validateBuilder(builder, { now = Date.now(), zone } = {}) {
  const b = builder || {};
  const clock = parseClock(b.time);
  if (['once', 'daily', 'weekdays', 'weekly', 'monthly'].includes(b.kind) && !clock) return { field: 'time', code: 'time' };
  if (b.kind === 'once') {
    const date = parseDate(b.date);
    if (!date) return { field: 'date', code: 'date' };
    if (wallToMs(date.y, date.mo, date.d, clock.h, clock.m, zone) <= now) return { field: 'date', code: 'past' };
  }
  if (b.kind === 'hourly') {
    const minute = Number(b.minute);
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) return { field: 'minute', code: 'minute' };
  }
  if (b.kind === 'weekly' && !normDays(b.days).length) return { field: 'days', code: 'days' };
  if (b.kind === 'monthly') {
    const dom = Number(b.dom);
    if (!Number.isInteger(dom) || dom < 1 || dom > 31) return { field: 'dom', code: 'dom' };
  }
  if (b.kind === 'custom' && !String(b.custom ?? '').trim()) return { field: 'custom', code: 'empty' };
  return null;
}

function single(field, lo, hi) {
  return /^\d+$/.test(field) && Number(field) >= lo && Number(field) <= hi ? Number(field) : null;
}

function dowList(field) {
  // A plain list of single days ("1", "mon,thu", "0,6"): no ranges or steps.
  const out = [];
  for (const part of String(field).toLowerCase().split(',')) {
    const value = cronNumber(part, DOW_NAMES);
    if (!Number.isInteger(value) || value < 0 || value > 7 || /[-/*]/.test(part)) return null;
    out.push(value % 7);
  }
  return normDays(out);
}

/** The builder kind and values for a cron expression, or null when only Custom can show it. */
export function cronToBuilder(expr) {
  const cron = parseCron(expr);
  if (!cron) return null;
  const [mi, h, dom, mon, dow] = cron.fields;
  if (mon !== '*') return null;
  const minute = single(mi, 0, 59);
  const hour = single(h, 0, 23);
  if (minute === null) return null;
  if (hour === null) {
    if (h === '*' && dom === '*' && dow === '*') return { kind: 'hourly', minute };
    return null;
  }
  const time = clockText(hour, minute);
  if (dom === '*' && dow === '*') return { kind: 'daily', time };
  if (dom === '*' && dow === '1-5') return { kind: 'weekdays', time };
  if (dom === '*') {
    const days = dowList(dow);
    return days && days.length ? { kind: 'weekly', time, days } : null;
  }
  const day = single(dom, 1, 31);
  if (day !== null && dow === '*') return { kind: 'monthly', time, dom: day };
  return null;
}

/** The wall-clock date and time of an ISO string as written (no zone conversion): { date, time } or null. */
export function isoWallClock(iso) {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/.exec(String(iso ?? ''));
  return match ? { date: match[1], time: `${match[2]}:${match[3]}` } : null;
}

/** A stored schedule ({kind, expr|minutes|run_at, display}) → a full builder (defaults fill the other kinds' fields). */
export function scheduleToBuilder(schedule, { now = Date.now(), zone } = {}) {
  const base = defaultBuilder({ now, zone });
  const s = schedule && typeof schedule === 'object' ? schedule : { kind: 'custom', display: String(schedule ?? '') };
  if (s.kind === 'once') {
    const wall = isoWallClock(s.run_at);
    if (wall) return { ...base, kind: 'once', date: wall.date, time: wall.time };
    return { ...base, kind: 'custom', custom: String(s.display || '') };
  }
  if (s.kind === 'interval') return { ...base, kind: 'custom', custom: intervalText(s.minutes) };
  if (s.kind === 'cron') {
    const mapped = cronToBuilder(s.expr);
    if (mapped) {
      const out = { ...base, ...mapped };
      if (mapped.kind === 'hourly') out.time = base.time;
      return out;
    }
    return { ...base, kind: 'custom', custom: String(s.expr || s.display || '') };
  }
  const text = String(s.expr || s.display || '');
  const mapped = parseCron(text) ? cronToBuilder(text) : null;
  return mapped ? { ...base, ...mapped } : { ...base, kind: 'custom', custom: text };
}

/** The stored-schedule shape a builder stands for (for describing and previewing), or null when Capiz can't tell. */
export function builderToScheduleObject(builder, { now = Date.now() } = {}) {
  const text = builderToSchedule(builder);
  if (!text) return null;
  if (builder.kind === 'once') return { kind: 'once', run_at: text, display: text };
  if (builder.kind !== 'custom') return { kind: 'cron', expr: text, display: text };
  const custom = parseCustom(text);
  if (!custom) return null;
  if (custom.kind === 'cron') return { kind: 'cron', expr: custom.expr, display: text };
  if (custom.kind === 'interval') return { kind: 'interval', minutes: custom.minutes, display: text };
  return { kind: 'once', run_at_ms: now + custom.minutes * 60_000, display: text };
}

// ---------------------------------------------------------------------------------------------------------------
// Next runs

/**
 * The next `count` run times (ms) of a stored schedule, after `from`. Intervals continue from `lastRunAt` (else
 * from `from`, as Hermes schedules a new interval job). A one-shot gives its time while it is still ahead.
 */
export function nextRuns(schedule, { from = Date.now(), count = 3, zone, lastRunAt = null } = {}) {
  const s = schedule || {};
  if (s.kind === 'cron') return nextCronRuns(s.expr, { from, count, zone });
  if (s.kind === 'interval') {
    const step = (Number(s.minutes) || 0) * 60_000;
    if (step <= 0) return [];
    let at = Number.isFinite(lastRunAt) ? lastRunAt + step : from + step;
    while (at <= from) at += step;
    return Array.from({ length: count }, (_, i) => at + i * step);
  }
  if (s.kind === 'once') {
    let at = Number(s.run_at_ms);
    if (!Number.isFinite(at)) {
      const wall = isoWallClock(s.run_at);
      const hasOffset = /([+-]\d{2}:?\d{2}|Z)$/.test(String(s.run_at || ''));
      if (hasOffset) at = Date.parse(s.run_at);
      else if (wall) {
        const date = parseDate(wall.date);
        const clock = parseClock(wall.time);
        at = date && clock ? wallToMs(date.y, date.mo, date.d, clock.h, clock.m, zone) : Number.NaN;
      }
    }
    return Number.isFinite(at) && at > from ? [at] : [];
  }
  return [];
}

/** The editor's preview: { runs: [ms], known } — known false means Capiz can't preview it (Hermes checks on save). */
export function previewBuilder(builder, { from = Date.now(), count = 3, zone } = {}) {
  const schedule = builderToScheduleObject(builder, { now: from });
  if (!schedule) return { runs: [], known: false };
  return { runs: nextRuns(schedule, { from, count, zone }), known: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Words

/** Intl time options for a locale: 24-hour locales get a two-digit hour ("08:00"), 12-hour ones "8:00 AM". */
export function clockOptions(locale) {
  let cycle = '';
  try { cycle = new Intl.DateTimeFormat(locale || undefined, { hour: 'numeric' }).resolvedOptions().hourCycle || ''; } catch { cycle = ''; }
  return { hour: cycle === 'h23' || cycle === 'h24' ? '2-digit' : 'numeric', minute: '2-digit' };
}

function timeFormatter(locale) {
  try { return new Intl.DateTimeFormat(locale || undefined, { ...clockOptions(locale), timeZone: 'UTC' }); } catch { return null; }
}

/** A wall-clock time in the locale's style ("08:00", "8:00 AM"). */
export function formatClock(h, m, locale) {
  const formatter = timeFormatter(locale);
  return formatter ? formatter.format(new Date(Date.UTC(2001, 0, 1, h, m))) : clockText(h, m);
}

/** A weekday name (0 = Sunday) in the locale ("Monday"). */
export function weekdayName(dow, locale, style = 'long') {
  try {
    return new Intl.DateTimeFormat(locale || undefined, { weekday: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + (Number(dow) % 7))));
  } catch {
    return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][Number(dow) % 7];
  }
}

function joinList(items, locale) {
  try { return new Intl.ListFormat(locale || undefined, { style: 'long', type: 'conjunction' }).format(items); } catch { return items.join(', '); }
}

function wallDateText(wall, locale, now, zone) {
  const date = parseDate(wall.date);
  if (!date) return wall.date;
  const sameYear = zoneParts(now, zone).y === date.y;
  try {
    return new Intl.DateTimeFormat(locale || undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' })
      .format(new Date(Date.UTC(date.y, date.mo - 1, date.d)));
  } catch {
    return wall.date;
  }
}

/** Words for an interval in minutes ("Every 30 minutes", "Every 2 hours", "Every day"). */
export function describeInterval(minutes, t) {
  const n = Number(minutes) || 0;
  if (n > 0 && n % 1440 === 0) return t('everyDays', { count: n / 1440 });
  if (n > 0 && n % 60 === 0) return t('everyHours', { count: n / 60 });
  return t('everyMinutes', { count: n });
}

/** Words for a cron expression, or null when it can't be said plainly. */
export function describeCron(expr, { t, locale } = {}) {
  const cron = parseCron(expr);
  if (!cron) return null;
  const [mi, h, dom, mon, dow] = cron.fields;
  if (mon !== '*') return null;
  const minute = single(mi, 0, 59);
  const hour = single(h, 0, 23);
  if (mi === '*' && h === '*' && dom === '*' && dow === '*') return t('everyMinutes', { count: 1 });
  const stepMin = /^\*\/(\d+)$/.exec(mi);
  if (stepMin && h === '*' && dom === '*' && dow === '*') return t('everyMinutes', { count: Number(stepMin[1]) });
  if (minute === null) return null;
  if (h === '*' && dom === '*' && dow === '*') return minute === 0 ? t('everyHours', { count: 1 }) : t('hourlyAt', { minute: pad2(minute) });
  const stepHour = /^\*\/(\d+)$/.exec(h);
  if (stepHour && dom === '*' && dow === '*') {
    const every = t('everyHours', { count: Number(stepHour[1]) });
    return minute === 0 ? every : t('withMinute', { text: every, minute: pad2(minute) });
  }
  if (hour === null) return null;
  const time = formatClock(hour, minute, locale);
  if (dom === '*' && dow === '*') return t('dailyAt', { time });
  if (dom === '*' && dow === '1-5') return t('weekdaysAt', { time });
  if (dom === '*') {
    const days = dowList(dow);
    if (!days || !days.length) return null;
    if (days.length === 2 && days[0] === 0 && days[1] === 6) return t('weekendsAt', { time });
    if (days.length === 7) return t('dailyAt', { time });
    const ordered = WEEK_ORDER.filter((d) => days.includes(d)).map((d) => weekdayName(d, locale));
    return t('weeklyAt', { days: joinList(ordered, locale), time });
  }
  const day = single(dom, 1, 31);
  if (day !== null && dow === '*') return t('monthlyAt', { day, time });
  return null;
}

/**
 * Words for a stored schedule: { text, mono }. mono = the text is an expression Capiz couldn't put in words.
 * opts: { t, locale, now, zone }.
 */
export function describeSchedule(schedule, { t, locale, now = Date.now(), zone } = {}) {
  const s = schedule && typeof schedule === 'object' ? schedule : { kind: '', display: String(schedule ?? '') };
  if (s.kind === 'interval') return { text: describeInterval(s.minutes, t), mono: false };
  if (s.kind === 'once') {
    const wall = isoWallClock(s.run_at);
    if (!wall) return { text: String(s.display || ''), mono: false };
    const clock = parseClock(wall.time);
    return { text: t('onceAt', { date: wallDateText(wall, locale, now, zone), time: formatClock(clock.h, clock.m, locale) }), mono: false };
  }
  const expr = s.kind === 'cron' ? String(s.expr || '') : String(s.expr || s.display || '');
  const words = describeCron(expr, { t, locale });
  if (words) return { text: words, mono: false };
  if (!expr) return { text: t('scheduleUnknown'), mono: false };
  return { text: expr, mono: true };
}

/** Words for the editor's current builder ({ text, mono }), or null when it is incomplete. */
export function describeBuilder(builder, opts = {}) {
  const schedule = builderToScheduleObject(builder, { now: opts.now });
  if (!schedule) return null;
  if (schedule.kind === 'once' && Number.isFinite(schedule.run_at_ms)) return { text: schedule.display, mono: true };
  return describeSchedule(schedule, opts);
}
