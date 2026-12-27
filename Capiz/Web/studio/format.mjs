// Capiz: locale-aware formatting for the management pages (BUILD-PLAN §4.8).
// Every helper takes the UI locale from lib/i18n.mjs (getLocale) unless `locale` is passed, and never throws:
// a value it cannot read becomes an en dash.

import { getLocale } from '../lib/i18n.mjs';
import { friendlyModelName } from '../lib/model-friendly-name.mjs';

const DASH = '–';

function loc(locale) {
  try {
    const value = locale || getLocale() || 'en';
    return Intl.getCanonicalLocales(value)[0] || 'en';
  } catch {
    return 'en';
  }
}

const cache = new Map();
function cached(kind, locale, options, make) {
  const key = `${kind}|${locale}|${JSON.stringify(options)}`;
  let value = cache.get(key);
  if (!value) {
    try { value = make(); } catch { value = make.fallback ? make.fallback() : null; }
    if (cache.size > 200) cache.clear();
    cache.set(key, value);
  }
  return value;
}

function numberFormat(locale, options = {}) {
  return cached('n', locale, options, () => new Intl.NumberFormat(locale, options));
}

/**
 * Milliseconds since the epoch from a Date, an ISO string, epoch seconds or epoch milliseconds.
 * Numbers below 1e11 are read as seconds (1e11 s is the year 5138; 1e11 ms is 1973), anything else as ms.
 * Returns NaN for empty or unreadable input.
 */
export function toMs(x) {
  if (x === null || x === undefined || x === '') return Number.NaN;
  if (x instanceof Date) return x.getTime();
  if (typeof x === 'number') {
    if (!Number.isFinite(x)) return Number.NaN;
    return Math.abs(x) < 1e11 ? x * 1000 : x;
  }
  if (typeof x === 'string') {
    const trimmed = x.trim();
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) return toMs(Number(trimmed));
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }
  return Number.NaN;
}

/** "now", "2 minutes ago", "in 3 hours", "yesterday" … (Intl.RelativeTimeFormat, numeric: 'auto'). */
export function relTime(x, { now = Date.now(), locale, style = 'long' } = {}) {
  const ms = toMs(x);
  if (!Number.isFinite(ms)) return DASH;
  const l = loc(locale);
  const rtf = cached('r', l, { style }, () => new Intl.RelativeTimeFormat(l, { numeric: 'auto', style }));
  const diff = (ms - now) / 1000;
  const abs = Math.abs(diff);
  const pick = (value, unit) => rtf.format(Math.round(value), unit);
  if (abs < 45) return rtf.format(0, 'second');
  if (abs < 45 * 60) return pick(diff / 60, 'minute');
  if (abs < 22 * 3600) return pick(diff / 3600, 'hour');
  if (abs < 26 * 86400) return pick(diff / 86400, 'day');
  if (abs < 320 * 86400) return pick(diff / (30.44 * 86400), 'month');
  return pick(diff / (365.25 * 86400), 'year');
}

const DATE_STYLES = Object.freeze({
  short: { dateStyle: 'short', timeStyle: 'short' },
  medium: { dateStyle: 'medium', timeStyle: 'short' },
  long: { dateStyle: 'long', timeStyle: 'short' },
  date: { dateStyle: 'medium' },
  'date-long': { dateStyle: 'long' },
  time: { timeStyle: 'short' },
  'time-seconds': { timeStyle: 'medium' },
});

/** A date and/or time in the UI locale. style: short | medium (default) | long | date | date-long | time | time-seconds. */
export function dateTime(x, { style = 'medium', locale, timeZone } = {}) {
  const ms = toMs(x);
  if (!Number.isFinite(ms)) return DASH;
  const l = loc(locale);
  const options = { ...(DATE_STYLES[style] || DATE_STYLES.medium), ...(timeZone ? { timeZone } : {}) };
  const formatter = cached('d', l, options, () => new Intl.DateTimeFormat(l, options));
  return formatter.format(new Date(ms));
}

const BYTE_UNITS = Object.freeze(['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte', 'petabyte']);

/** Bytes in Finder style (1000-based): "980 bytes", "1.5 MB", "17.2 GB". */
export function bytes(n, { locale } = {}) {
  const value = Number(n);
  if (!Number.isFinite(value) || value < 0) return DASH;
  const l = loc(locale);
  let index = 0;
  let scaled = value;
  while (scaled >= 1000 && index < BYTE_UNITS.length - 1) {
    scaled /= 1000;
    index += 1;
  }
  const digits = index === 0 ? 0 : (scaled < 10 ? 1 : 0);
  return numberFormat(l, { style: 'unit', unit: BYTE_UNITS[index], unitDisplay: index === 0 ? 'long' : 'short', maximumFractionDigits: digits }).format(scaled);
}

/** A plain number with grouping ("3,171"). */
export function num(n, { locale, maximumFractionDigits = 2 } = {}) {
  const value = Number(n);
  if (n === null || n === undefined || n === '' || !Number.isFinite(value)) return DASH;
  return numberFormat(loc(locale), { maximumFractionDigits }).format(value);
}

/** A compact number ("1.2K", "3.4M"). */
export function compact(n, { locale } = {}) {
  const value = Number(n);
  if (n === null || n === undefined || n === '' || !Number.isFinite(value)) return DASH;
  return numberFormat(loc(locale), { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

function unitPart(l, value, unit) {
  return numberFormat(l, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 0 }).format(value);
}

/**
 * A duration in seconds. style 'short' (default): "42 sec", "3 min 12 sec", "2 hr 5 min", "3 days 4 hr";
 * style 'clock': "0:42", "1:12", "1:02:03" (elapsed timers).
 */
export function duration(seconds, { style = 'short', locale } = {}) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value < 0) return DASH;
  const total = Math.round(value);
  if (style === 'clock') {
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (x) => String(x).padStart(2, '0');
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }
  const l = loc(locale);
  if (total < 60) return unitPart(l, total, 'second');
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const parts = [];
  if (days) parts.push(unitPart(l, days, 'day'), ...(hours ? [unitPart(l, hours, 'hour')] : []));
  else if (hours) parts.push(unitPart(l, hours, 'hour'), ...(minutes ? [unitPart(l, minutes, 'minute')] : []));
  else parts.push(unitPart(l, minutes, 'minute'), ...(secs ? [unitPart(l, secs, 'second')] : []));
  return parts.join(' ');
}

/** A fraction (0..1) as a percentage ("42%"); `digits` fraction digits (default 0). */
export function pct(x, { locale, digits = 0 } = {}) {
  const value = Number(x);
  if (x === null || x === undefined || x === '' || !Number.isFinite(value)) return DASH;
  return numberFormat(loc(locale), { style: 'percent', maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(value);
}

/** A list joined the locale's way ("a, b and c"). */
export function list(items, { locale, type = 'conjunction' } = {}) {
  const values = (Array.isArray(items) ? items : []).map(String).filter(Boolean);
  if (!values.length) return '';
  const l = loc(locale);
  const formatter = cached('l', l, { type }, () => new Intl.ListFormat(l, { style: 'long', type }));
  return formatter ? formatter.format(values) : values.join(', ');
}

export const DASH_TEXT = DASH;

/**
 * A model's friendly name, as the chat composer's model chip shows it ("claude-haiku-4-5" → "Haiku 4.5"), so the
 * management pages name a model the same way (rev-ux-9). Show the raw id as secondary text or a tooltip. '' for none.
 */
export function modelName(id) {
  const raw = String(id ?? '').trim();
  if (!raw) return '';
  try { return friendlyModelName(raw) || raw; } catch { return raw; }
}

/** A model of another engine (Ollama, llama.cpp …) as that one writes it. The id can be a path: without the folders and the ending of the file. */
export const fileModelName = (id) => String(id ?? '').split('/').pop().replace(/\.gguf$/i, '').trim();
