// Capiz › Chat: a gantt chart: what is done from when to when, as bars below one scale.
//
// A time here is a day and an hour as they stand in a calendar, without a zone, kept as the milliseconds of that day and hour in UTC. Nothing is
// read by `Date` itself, so the chart is the same in every zone. Only "today" comes from the clock of the Mac.
import { getLocale } from '../../../../lib/i18n.mjs';
import { high, label, LINE, svg, widest, words, wrap } from './draw.mjs';

export const kinds = ['gantt'];

export const STRINGS = {
  ganttName: 'Schedule',
  ganttToday: 'Today',
  ganttDone: 'Done',
  ganttActive: 'Under way',
  ganttCrit: 'Critical',
  ganttPlanned: 'Planned',
  ganttDay: 'Day {n}',
  ganttDays: 'Day {n} to {to}',
  ganttWeek: 'Week {n}',
  ganttMonth: 'Month {n}',
  ganttYear: 'Year {n}',
  ganttUnread: 'Capiz can\'t read this date',
};

const MOST = 150;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

// ---------- days and hours ----------
/** February 30, which models like, is the last day of February. */
function timeOf(year, month = 0, day = 1, hour = 0, minute = 0, second = 0, rest = 0) {
  const at = new Date(0);
  at.setUTCFullYear(year, month + 1, 0);
  at.setUTCDate(Math.min(day, at.getUTCDate()));
  return at.getTime() + hour * HOUR + minute * MINUTE + second * 1000 + rest;
}
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
const monthOf = (name) => { const word = name.toLowerCase().replace(/\.$/, '').replace('ae', 'ä'); return MONTHS.findIndex((month) => word === month || word === month.slice(0, 3) || (word === 'sept' && month === 'september')) % 12; };

const TOKENS = {
  YYYY: ['(\\d{4})', 'year'], YY: ['(\\d{2})', 'short'], MMMM: ['([a-zä]{3,9}\\.?)', 'name'], MMM: ['([a-zä]{3,9}\\.?)', 'name'], MM: ['(\\d{1,2})', 'month'], M: ['(\\d{1,2})', 'month'],
  Do: ['(\\d{1,2})(?:st|nd|rd|th)?', 'day'], DD: ['(\\d{1,2})', 'day'], D: ['(\\d{1,2})', 'day'], HH: ['(\\d{1,2})', 'hour'], H: ['(\\d{1,2})', 'hour'], hh: ['(\\d{1,2})', 'hour'], h: ['(\\d{1,2})', 'hour'],
  mm: ['(\\d{1,2})', 'minute'], m: ['(\\d{1,2})', 'minute'], ss: ['(\\d{1,2})', 'second'], s: ['(\\d{1,2})', 'second'], SSS: ['(\\d{1,3})', 'rest'], A: ['([ap]m)', 'half'], a: ['([ap]m)', 'half'],
  X: ['(\\d{1,12})', 'unix'], x: ['(\\d{1,15})', 'milli'],
};
const TOKEN = /YYYY|YY|MMMM|MMM|MM|M|Do|DD|D|HH|H|hh|h|mm|m|SSS|ss|s|A|a|X|x|./gs;

/** `dateFormat` as a pattern: { pattern, fields }, or null when it is none. No field twice: a stranger's pattern must not take for ever. */
function formatOf(text) {
  const fields = [];
  const pattern = (text.slice(0, 40).match(TOKEN) ?? []).map((token) => {
    if (!Object.hasOwn(TOKENS, token)) return token === ' ' ? '\\s+' : token.replace(/[^\p{L}\p{N}]/u, '\\$&');
    fields.push(TOKENS[token][1]);
    return TOKENS[token][0];
  }).join('');
  return fields.length && new Set(fields).size === fields.length ? { pattern: new RegExp(`^${pattern}$`, 'i'), fields } : null;
}

/** What models write although `dateFormat` says something else. */
const FORMATS = ['YYYY-M-D', 'YYYY/M/D', 'YYYY.M.D', 'YYYY-M-D H:m', 'YYYY-M-D H:m:s', 'D.M.YYYY', 'D-M-YYYY', 'YYYY-M', 'YYYY', 'H:m', 'Do MMM YYYY', 'D. MMM YYYY', 'MMM Do YYYY', 'MMM YYYY', 'M/D/YYYY', 'D/M/YYYY', 'Do MMM', 'D. MMM', 'MMM Do'].map(formatOf);

/** The time that stands in `text`: { time, clock }, or null. `clock`: it has no day, only an hour. A day without a year belongs to `year`. */
function parse(text, format, year) {
  const plain = text.replace(/(\d)T(\d)/, '$1 $2').replace(/Z$/, '');
  for (const one of [format, ...FORMATS]) {
    const match = one?.pattern.exec(plain);
    if (!match) continue;
    const has = Object.fromEntries(one.fields.map((field, i) => [field, /^\d+$/.test(match[i + 1]) ? Number(match[i + 1]) : match[i + 1]]));
    if (has.unix !== undefined || has.milli !== undefined) return { time: has.milli ?? has.unix * 1000, clock: false };
    const month = has.name ? monthOf(has.name) : (has.month ?? 1) - 1;
    if (month < 0 || month > 11 || has.day === 0 || has.day > 31 || has.hour > 24 || has.minute > 59) continue;
    const hour = has.half ? (has.hour % 12) + (/^p/i.test(has.half) ? 12 : 0) : has.hour;
    const clock = !one.fields.some((field) => ['year', 'short', 'name', 'month', 'day'].includes(field));
    return { time: timeOf(clock ? 1970 : has.year ?? (has.short === undefined ? year : 2000 + has.short), month, has.day, hour, has.minute, has.second, has.rest), clock };
  }
  return null;
}

/** Months and years are as long as the calendar says; half of one is counted in days. */
function later(time, count, unit) {
  const size = { rest: 1, second: 1000, minute: MINUTE, hour: HOUR, day: DAY, week: WEEK }[unit];
  if (size) return time + count * size;
  const months = unit === 'year' ? count * 12 : count;
  if (!Number.isInteger(months)) return time + months * 30.44 * DAY;
  const at = new Date(time);
  return timeOf(at.getUTCFullYear(), at.getUTCMonth() + months, at.getUTCDate()) + (time - dayOf(time));
}
const dayOf = (time) => Math.floor(time / DAY) * DAY;

// ---------- reading ----------
const SETTING = /^(dateFormat|axisFormat|tickInterval|excludes|includes|todayMarker|weekday|weekend|displayMode|inclusiveEndDates|topAxis|click|style|class|classDef|acc(?:Title|Descr))\b\s*:?\s*(.*)$/i;
const STATE = /^(done|active|critical|crit|milestone|vert)(?=\s|$)\s*/i;
const LENGTH = /^(\d{1,6}(?:\.\d{1,3})?)\s*([a-z]*)$/i;
const UNITS = [['month', /^(?:M|mo|mon|months?)$/], ['rest', /^(?:ms|milliseconds?)$/i], ['minute', /^(?:m|mins?|minutes?)$/i], ['second', /^(?:s|secs?|seconds?)$/i], ['hour', /^(?:h|hrs?|hours?)$/i], ['day', /^(?:|d|days?)$/i], ['week', /^(?:w|wks?|weeks?)$/i], ['month', /^months?$/i], ['year', /^(?:y|yrs?|years?)$/i]];
/** "1h30m", "1h 30min", "1d 12h". */
const TWO = /^(\d{1,6})\s*([a-z]+)\s*(\d{1,6})\s*([a-z]+)$/i;
const FIXED = { second: 1000, minute: MINUTE, hour: HOUR, day: DAY };
/** "March 1, 2025": the comma in it divides nothing. */
const COMMA = /((?<![\p{L}\d])(?:([\p{L}]{3,9})\.?\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}\.?\s+([\p{L}]{3,9})\.?)),(\s*\d{4})(?![\d./-])/giu;
const SPAN = /^(\S.*?)(?:\s+(?:to|until|bis|-)\s+|\s*[–—]\s*)(\S.*)$/i;
const ID = /^[\p{L}\p{N}_.-]+$/u;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const unitOf = (word) => UNITS.find(([, pattern]) => pattern.test(word))?.[0];
/** What stands behind the name of a task: { states, id, after, until, dates, length }, or null when that is no plan. */
function planOf(text, { format, year, hours }) {
  const plan = { states: new Set(), id: null, after: [], until: null, dates: [], length: null };
  const joined = text.replace(COMMA, (all, day, before, behind, rest) => (monthOf(before ?? behind) < 0 ? all : `${day}${rest}`));
  for (let item of joined.split(',').map((one) => one.trim())) {
    for (let state; (state = STATE.exec(item)); item = item.slice(state[0].length)) plan.states.add(state[1].toLowerCase().replace('critical', 'crit').replace('vert', 'milestone'));
    if (!item) continue;
    const [, word, ids] = /^(after|until)\s+(.+)$/i.exec(item) ?? [];
    const date = parse(item, format, year);
    const [, count, short] = LENGTH.exec(item) ?? [];
    // "3m" are three minutes for mermaid. Where nobody speaks of hours it was meant as three months.
    const unit = short === 'm' && !hours && count <= 24 ? 'month' : count && unitOf(short);
    const [, big, bigUnit, small, smallUnit] = TWO.exec(item) ?? [];
    const two = big && Number(big) * FIXED[unitOf(bigUnit)] + Number(small) * FIXED[/^m$/i.test(smallUnit) ? 'minute' : unitOf(smallUnit)];
    const span = SPAN.exec(item)?.slice(1).map((one) => parse(one, format, year));
    if (/^after$/i.test(word)) plan.after.push(...ids.split(/\s+/));
    else if (word) plan.until = ids;
    else if (date) plan.dates.push(date);
    else if (span?.every(Boolean)) plan.dates.push(...span);
    else if (unit) plan.length = { count: Number(count), unit };
    else if (two) plan.length = { count: two / MINUTE, unit: 'minute' };
    else if (!ID.test(item) || (unitOf(bigUnit ?? '-') && unitOf(smallUnit))) return null;
    else if (plan.after.length) plan.after.push(item);
    else plan.id ??= item;
  }
  return plan.dates.length || plan.length || plan.after.length || plan.until || plan.states.has('milestone') ? plan : null;
}

/** The name before a ":" and the plan behind it. Both can hold more of them ("Phase 1: Design :a1, 09:00, 2h"), so the first that gives a plan counts. */
function taskOf(line, how) {
  const marks = [...line.matchAll(/[:：]/g)];
  for (const { index } of (marks.length ? marks : [...line.matchAll(/,/g)]).slice(0, 12)) {
    const name = label(line.slice(0, index).replace(/^[-*•]\s+/, ''));
    const plan = name && planOf(line.slice(index + 1), how);
    if (plan) return { name, ...plan };
  }
  // It has a name and something behind it, but no time that we can read. The ":" of an hour divides nothing.
  const [, name, written] = /^(.*\S)\s*[:：](?!(?<=\d.)\d\d(?!\d))\s*(\S.*)$/.exec(line) ?? [];
  const items = written?.split(',').map((one) => one.trim()).filter((one) => one && one !== STATE.exec(one)?.[0]) ?? [];
  const unread = label(items.join(', ')).replace(/\n/g, ' ');
  return unread && label(name) ? { name: label(name.replace(/^[-*•]\s+/, '')), unread, ids: items.filter((one) => ID.test(one)) } : null;
}

/** Which days do not count ("excludes weekends"): { has(time), week: how many days of a week do }. null: every day does. */
function offDays(settings, how) {
  const days = new Set();
  const dates = new Set();
  for (const word of (settings.get('excludes') ?? '').split(/[,\s]+/).filter(Boolean)) {
    if (/^weekends?$/i.test(word)) { days.add(6); days.add(/^friday/i.test(settings.get('weekend')) ? 5 : 0); }
    else if (WEEKDAYS.includes(word.toLowerCase())) days.add(WEEKDAYS.indexOf(word.toLowerCase()));
    else { const date = parse(word, how.format, how.year); if (date) dates.add(dayOf(date.time)); }
  }
  if (days.size === 7 || !(days.size + dates.size)) return null;
  // A week without its weekend has five days.
  return { week: 7 - days.size, has: (time) => days.has(new Date(time).getUTCDay()) || dates.has(dayOf(time)) };
}

/** { sections: [{ name, tasks: [{ name, states, start, end, shown }] }], relative, clock, whole, marker } or null. */
function read({ rest }, year) {
  const lines = rest.map((line) => line.text.slice(0, 600).replace(/\s+/g, ' '));
  const settings = new Map(lines.map((line) => SETTING.exec(line)).filter(Boolean).map(([, name, value]) => [name.toLowerCase(), value]));
  const format = formatOf(settings.get('dateformat') ?? '');
  const how = { format, year, hours: Boolean(format?.fields.includes('hour')) || lines.some((line) => /[,:]\s*[\d.]+\s*(?:h|hrs?|hours?)(?:\s*\d+\s*m[a-z]*)?\s*$/i.test(line)) };
  const sections = [{ name: '', tasks: [] }];
  for (const line of lines) {
    const section = /^section\b\s*[:：]?\s*(.*)$/i.exec(line);
    if (section) sections.push({ name: label(section[1]), tasks: [] });
    else if (!SETTING.test(line)) { const task = taskOf(line, how); if (task) sections.at(-1).tasks.push(task); }
  }
  const listed = sections.flatMap((one) => one.tasks);
  const tasks = listed.filter((task) => !task.unread);
  if (!tasks.length || listed.length > MOST) return null;

  const dates = tasks.flatMap((task) => task.dates);
  const real = dates.filter((date) => !date.clock);
  const relative = !dates.length;                              // only lengths: then it counts from "Day 1"
  const first = relative ? 0 : Math.min(...(real.length ? real : dates).map((date) => date.time));
  const off = relative ? null : offDays(settings, how);
  const byId = new Map(tasks.filter((task) => task.id).map((task) => [task.id, task]));
  // Where a task begins that comes after one that we can't read, nobody knows, and all behind it would stand in the wrong place.
  const lost = new Set(listed.flatMap((task) => task.ids ?? []).filter((id) => !byId.has(id)));
  const own = (task) => task.dates.some((date) => !date.clock || !real.length) || task.after.some((id) => byId.has(id));
  if (listed.some((task, i) => !task.unread && ([...task.after, task.until].some((id) => lost.has(id)) || (listed[i - 1]?.unread && !own(task))))) return null;
  const inclusive = settings.has('inclusiveenddates');
  const lasting = (start, { count, unit }) => {
    let left = off && Math.ceil(count * (unit === 'week' ? off.week : 1));
    if (!off || (unit !== 'day' && unit !== 'week') || left > 5000) return later(start, count, unit);
    let end = start;
    for (; left > 0; end += DAY) if (!off.has(end)) left -= 1;
    return end;
  };
  const solve = (task) => {
    // Already known, or one that waits for itself.
    if (!task || task.end !== undefined || task.busy) return task;
    task.busy = true;
    const zero = tasks.slice(0, tasks.indexOf(task)).findLast((one) => solve(one).end !== undefined)?.end ?? first;
    const ends = task.after.map((id) => solve(byId.get(id))?.end).filter((end) => end !== undefined);
    const [one, two] = task.dates.map((date) => (date.clock && real.length ? dayOf(zero) + date.time : date.time));
    let start = ends.length ? Math.max(...ends) : one ?? zero;
    if (off && (ends.length || one === undefined)) for (let i = 0; i < 400 && off.has(start); i += 1) start += DAY;
    let end = ends.length ? one : two;
    const until = solve(byId.get(task.until))?.start;
    const day = how.hours ? HOUR : DAY;
    if (task.length?.count === 0) task.states.add('milestone');
    if (end !== undefined) {
      if (end < start && task.dates.at(-1).clock) end += DAY;        // past midnight
      task.shown = end;
      if (inclusive) end += DAY;
      if (end <= start) { end = start + day; task.shown = start; }
    } else if (until > start) end = until;
    else if (task.length) end = lasting(start, task.length);
    else end = task.states.has('milestone') ? start : start + day;
    Object.assign(task, { start, end });
    return task;
  };
  tasks.forEach(solve);
  const whole = tasks.every(({ start, end }) => start === dayOf(start) && end === dayOf(end));
  for (const task of tasks) task.shown ??= whole ? Math.max(task.start, task.end - DAY) : task.end;
  return { sections: sections.filter((one) => one.tasks.length), tasks, relative, clock: !relative && !real.length, whole, marker: !relative && real.length > 0 && !/^off\b/i.test(settings.get('todaymarker') ?? '') };
}

// ---------- the scale ----------
const TEXT = { size: 13, weight: 450 };
const SMALL = { size: 11.5, weight: 450 };
const TAG = { size: 11.5, weight: 650 };
const cut = (text, most) => { const [first = '', ...more] = wrap(text, most, SMALL); return more.length ? `${first.replace(/[\s,.…]+$/, '')}…` : first; };

const dates = (options) => { const all = { timeZone: 'UTC', ...options }; try { return new Intl.DateTimeFormat(getLocale(), all); } catch { return new Intl.DateTimeFormat('en', all); } };
/** Hours and minutes since the beginning, for a chart that names no day: "1:30". */
const elapsed = (time) => `${Math.floor(time / HOUR)}:${String(Math.round((time % HOUR) / MINUTE)).padStart(2, '0')}`;

const STEPS = [[MINUTE, [1, 2, 5, 10, 15, 30]], [HOUR, [1, 2, 3, 6, 12]], [DAY, [1, 2]], [WEEK, [1, 2]], ['month', [1, 2, 3, 6]], ['year', [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]]];
const LENGTHS = { month: 30.44 * DAY, year: 365.25 * DAY };

/** The marks of a scale between two times: [time] at every `count`th unit. Weeks begin on Monday, or with the first day if there is no calendar. */
function marksOf(unit, count, { from, to, relative }) {
  const out = [];
  if (LENGTHS[unit]) {
    const step = unit === 'year' ? count * 12 : count;
    const at = new Date(from);
    const zero = relative ? 1970 * 12 : 0;
    const now = at.getUTCFullYear() * 12 + at.getUTCMonth() - zero;
    for (let k = Math.floor(now / step) * step; ; k += step) {
      const time = timeOf(Math.floor((k + zero) / 12), (k + zero) % 12);
      if (time > to) return out;
      if (time >= from) out.push(time);
    }
  }
  const zero = unit === WEEK && !relative ? 4 * DAY : 0;
  for (let time = Math.ceil((from - zero) / (unit * count)) * unit * count + zero; time <= to; time += unit * count) out.push(time);
  return out;
}

/** The finest scale whose words have room: [{ time, x, text }]. `place` gives the x of a time, words stay between `least` and `most`. */
function scale(range, { t, place, least, most, now }) {
  const { from, to, relative, whole } = range;
  const years = new Date(from).getUTCFullYear() !== new Date(to).getUTCFullYear() || new Date(from).getUTCFullYear() !== now.getFullYear();
  const clock = dates({ hour: 'numeric', minute: '2-digit' });
  const [day, month, year] = [{ month: 'short', day: 'numeric' }, { month: 'short' }, { year: 'numeric' }].map((options) => [dates(options), dates({ ...options, year: 'numeric' })]);
  for (const [unit, counts] of STEPS) {
    if (whole && unit < DAY) continue;
    for (const count of counts) {
      const size = (LENGTHS[unit] ?? unit) * count;
      if ((place(from + size) - place(from)) < 28) continue;
      let last = null;
      const marks = marksOf(unit, count, range).map((time) => {
        const at = new Date(time);
        const fresh = years && at.getUTCFullYear() !== last;
        last = at.getUTCFullYear();
        let text;
        if (relative) {
          const since = (last - 1970) * 12 + at.getUTCMonth();
          text = unit === DAY ? t('ganttDay', { n: time / DAY + 1 }) : unit === WEEK ? t('ganttWeek', { n: time / WEEK + 1 }) : unit === 'month' ? t('ganttMonth', { n: since + 1 }) : unit === 'year' ? t('ganttYear', { n: since / 12 + 1 }) : elapsed(time);
        } else if (unit < DAY && (range.clock || time !== dayOf(time))) text = clock.format(at);
        else text = (unit === 'month' ? month : unit === 'year' ? year : day)[Number(fresh)].format(at);
        const w = widest([text], SMALL);
        return { time, x: place(time), text, w, middle: Math.min(most - w / 2, Math.max(least + w / 2, place(time))) };
      });
      if (marks.every((mark, i) => i === 0 || mark.middle - mark.w / 2 - marks[i - 1].middle - marks[i - 1].w / 2 > 14)) return marks;
    }
  }
  return [];
}

// ---------- drawing ----------
const COLOURS = ['violet', 'teal', 'blue', 'green', 'amber'];           // rose is what is critical, gray what is done
const GAP = 16;
const INSET = 8;                        // room for a milestone at the edge of the scale

/** When a task is, in words: "Feb 1 – 3". */
function whenOf({ tasks, relative, clock, whole, from, to }, t) {
  if (relative && !whole) return ({ start, end }) => (end > start ? `${elapsed(start)} – ${elapsed(end)}` : elapsed(start));
  if (relative) return ({ start, shown }) => (shown > start ? t('ganttDays', { n: start / DAY + 1, to: shown / DAY + 1 }) : t('ganttDay', { n: start / DAY + 1 }));
  const [long, years] = [to - from > 2 * LENGTHS.year, tasks.every((task) => [task.start, task.end].every((time) => new Date(time).getUTCMonth() === 0 && new Date(time).getUTCDate() === 1))];
  const day = clock ? {} : long && years ? { year: 'numeric' } : long ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' };
  const format = dates({ ...day, ...(whole ? {} : { hour: 'numeric', minute: '2-digit' }) });
  return ({ start, shown }) => {
    if (shown <= start) return format.format(start);
    // Over midnight `formatRange` would add the days, and a chart of hours has none.
    return clock && dayOf(start) !== dayOf(shown) ? `${format.format(start)} – ${format.format(shown)}` : format.formatRange(start, shown);
  };
}

export function draw(block, { t, width, now = new Date() }) {
  const plan = block.rest.length <= 3 * MOST && read(block, now.getFullYear());
  if (!plan) return null;
  const { sections, tasks } = plan;
  const from = Math.min(...tasks.map((task) => task.start));
  const to = Math.max(from + (plan.whole ? DAY : MINUTE), ...tasks.map((task) => task.end));
  const range = { ...plan, from, to };
  const when = whenOf(range, t);
  const w = Math.round(Math.min(900, Math.max(320, width)));

  // The names and the days stand in columns beside the bars. Where that leaves too little for the bars, they stand above each one.
  const all = sections.flatMap((one) => one.tasks);
  const whens = new Map(all.map((task) => [task, task.unread ? cut(task.unread, 130) : when(task)]));
  const whenW = widest([...whens.values()], SMALL);
  const nameW = widest(all.flatMap((task) => wrap(task.name, 200, TEXT)), TEXT);
  const beside = w - nameW - whenW - 2 * GAP >= 280;
  const left = beside ? nameW + whenW + 2 * GAP : 1;
  const right = w - 1;
  const place = (time) => left + INSET + ((time - from) / (to - from)) * (right - left - 2 * INSET);

  const marks = scale(range, { t, place, least: left, most: right, now });
  const stated = tasks.some((task) => ['done', 'active', 'crit'].some((state) => task.states.has(state)));
  const [front, says, bands] = [[], [], []];                   // bands: { from, to, bars, words: [from, to] } from top to bottom
  let y = 1;
  const band = (h, bars, ...stand) => { bands.push({ from: y, to: y + h, bars, words: stand }); y += h; };
  if (marks.length) { front.push(marks.map((mark) => words([mark.text], mark.middle, y, SMALL, { anchor: 'middle', name: 'quiet' }))); y += 21; }

  sections.forEach(({ name, tasks: own }, i) => {
    const colour = COLOURS[i % COLOURS.length];
    if (name) {
      const rows = wrap(name, w - 2, TAG);
      if (i > 0) band(8, beside);
      front.push(svg('g', { class: `hs-lc-c-${colour}` }, words(rows, 1, y + 3, TAG, { name: 'quiet is-strong' })));
      band(high(rows, TAG) + 8, beside, [1, 1 + widest(rows, TAG)]);
      says.push(name);
    }
    for (const task of own) {
      const has = (state) => task.states.has(state);
      const said = whens.get(task);
      const rows = wrap(task.name, beside ? 200 : Math.max(120, w - 2 - whenW - GAP), TEXT);
      const h = high(rows, TEXT);
      const small = (TEXT.size - SMALL.size) * LINE / 2;
      if (beside) front.push(words(rows, 1, y + 5, TEXT), words([said], nameW + GAP, y + 5 + small, SMALL, { name: 'quiet' }));
      else {
        front.push(words(rows, 1, y + 3, TEXT), words([said], right, y + 3 + small, SMALL, { anchor: 'end', name: 'quiet' }));
        band(h + 5, false, [1, 1 + widest(rows, TEXT)], [right - widest([said], SMALL), right]);
      }
      const size = beside ? 14 : 12;
      const middle = beside ? y + 5 + (TEXT.size * LINE) / 2 : y + 8;
      if (task.unread) {
        const why = cut(t('ganttUnread'), right - left - INSET);
        front.push(words([why], left + INSET, middle - (SMALL.size * LINE) / 2, SMALL, { name: 'quiet' }));
        band(beside ? h + 10 : 21, true, [left + INSET, left + INSET + widest([why], SMALL)]);
        says.push(`${task.name}: ${said}, ${t('ganttUnread')}`.replace(/\n/g, ' '));
        continue;
      }
      band(beside ? h + 10 : 21, true);
      const [a, b] = [place(task.start), place(task.end)];
      const full = has('active') || !stated || (has('milestone') && !has('done'));
      const shape = `hs-lc-fig-${full ? 'full' : 'box'}`;
      front.push(svg('g', { class: `hs-lc-c-${has('crit') ? 'rose' : has('done') ? 'gray' : colour}` }, has('milestone')
        ? svg('path', { class: shape, d: `M${(a + b) / 2} ${middle - 7} l7 7 l-7 7 l-7 -7 Z`, 'stroke-linejoin': 'round' })
        : [svg('rect', { class: shape, x: a, y: middle - size / 2, width: Math.max(5, b - a), height: size, rx: Math.min(4, Math.max(5, b - a) / 2) }),
          has('done') && b - a >= 20 && svg('path', { class: 'hs-lc-fig-line', d: `M${a + 6} ${middle} l2.8 2.8 l5 -5.4`, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })]));
      says.push([`${task.name}: ${said}`, has('done') && t('ganttDone'), has('active') && t('ganttActive'), has('crit') && t('ganttCrit')].filter(Boolean).join(', ').replace(/\n/g, ' '));
    }
  });
  /** A line at x from top to bottom, but not where words stand; the lines of the scale only where the bars are. */
  const column = (x, everywhere) => {
    const parts = [];
    for (const one of bands) {
      if ((!one.bars && !everywhere) || one.words.some(([a, b]) => x > a - 4 && x < b + 4)) continue;
      if (parts.at(-1)?.[1] === one.from) parts.at(-1)[1] = one.to; else parts.push([one.from, one.to]);
    }
    return parts.map(([a, b]) => `M${x} ${a} V${b}`).join(' ');
  };
  const grid = marks.length > 0 && svg('path', { class: 'hs-lc-fig-grid', d: marks.map((mark) => column(mark.x)).join(' ') });
  const today = timeOf(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
  let line;
  if (plan.marker && today >= from && today < to) {
    const x = place(today);
    const half = widest([t('ganttToday')], TAG) / 2;
    line = svg('g', { class: 'hs-lc-c-rose' }, svg('path', { class: 'hs-lc-fig-line', d: column(x, true) }), words([t('ganttToday')], Math.min(right - half, Math.max(left + half, x)), y + 2, TAG, { anchor: 'middle', name: 'quiet is-strong' }));
    y += 20;
  }
  // What the kinds of bars mean, if there is more than one.
  if (stated) {
    const kindsOf = [['done', 'ganttDone', 'gray', 'box'], ['active', 'ganttActive', COLOURS[0], 'full'], ['crit', 'ganttCrit', 'rose', 'box']].filter(([state]) => tasks.some((task) => task.states.has(state)));
    if (tasks.some((task) => !task.states.size)) kindsOf.push(['', 'ganttPlanned', COLOURS[0], 'box']);
    let x = 1;
    y += 8;
    for (const [, key, colour, shape] of kindsOf) {
      const long = widest([t(key)], SMALL) + 18;
      if (x > 1 && x + long > right) { x = 1; y += 20; }
      front.push(svg('g', { class: `hs-lc-c-${colour}` }, svg('rect', { class: `hs-lc-fig-${shape}`, x, y: y + 3, width: 12, height: 10, rx: 3 })), words([t(key)], x + 18, y, SMALL, { name: 'quiet' }));
      x += long + GAP;
    }
    y += 18;
  }
  const h = Math.ceil(y + 1);
  return { el: svg('svg', { viewBox: `0 0 ${w} ${h}` }, grid, front, line), w, h, name: block.title || t('ganttName'), says };
}
