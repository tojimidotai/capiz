// Capiz › Routines: words for times, schedules, delivery and row status (pure; Intl + the page's translator).
// Kept apart from the DOM so node tests can check what a row says.

import { describeSchedule, zoneParts, clockOptions } from './schedule.mjs';
import { statusOf, deliverTokens } from './store.mjs';

function dayKey(ms, zone) {
  const p = zoneParts(ms, zone);
  return Date.UTC(p.y, p.mo - 1, p.d) / 86_400_000;
}

function timeOf(ms, locale, zone) {
  try {
    return new Intl.DateTimeFormat(locale || undefined, { ...clockOptions(locale), ...(zone ? { timeZone: zone } : {}) }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}

/**
 * A moment in plain words, relative to today: "today 08:00", "tomorrow 19:00", "Mon 19:00" (within 6 days),
 * "Dec 24, 09:00" (else; with the year when it differs). opts: { now, locale, t, zone }.
 */
export function whenText(ms, { now = Date.now(), locale, t, zone } = {}) {
  if (!Number.isFinite(ms)) return '';
  const time = timeOf(ms, locale, zone);
  const diff = dayKey(ms, zone) - dayKey(now, zone);
  if (diff === 0) return t('todayAt', { time });
  if (diff === 1) return t('tomorrowAt', { time });
  if (diff === -1) return t('yesterdayAt', { time });
  if (Math.abs(diff) <= 6) {
    let day = '';
    try { day = new Intl.DateTimeFormat(locale || undefined, { weekday: 'short', ...(zone ? { timeZone: zone } : {}) }).format(new Date(ms)); } catch { day = ''; }
    return t('dayAt', { day, time });
  }
  const sameYear = zoneParts(ms, zone).y === zoneParts(now, zone).y;
  let date = '';
  try {
    date = new Intl.DateTimeFormat(locale || undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), ...(zone ? { timeZone: zone } : {}) }).format(new Date(ms));
  } catch {
    date = new Date(ms).toISOString().slice(0, 10);
  }
  return t('dateAt', { date, time });
}

/** A routine's schedule in words: { text, mono } (mono = an expression shown as written). */
export function scheduleWords(job, { t, locale, now = Date.now() } = {}) {
  return describeSchedule(job?.schedule, { t, locale, now, zone: job?.timezone || undefined });
}

/** One delivery token in words. targets: the agent's delivery targets ([{id, name, home_target_set}]). */
export function deliverLabel(token, { t, targets = [] } = {}) {
  const value = String(token || '');
  if (value === 'inbox') return t('deliverInbox');
  if (value === 'local') return t('deliverLocal');
  if (value === 'origin') return t('deliverOrigin');
  const known = (Array.isArray(targets) ? targets : []).find((target) => target.id === value);
  if (value.startsWith('bot-chat:')) return t('deliverBotChat', { agent: value.slice('bot-chat:'.length) });
  if (known?.name) return String(known.name);
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : '';
}

/** All of a routine's delivery tokens in words ("Inbox, Telegram"). */
export function deliverSummary(tokens, opts = {}) {
  const words = deliverTokens(tokens).map((token) => deliverLabel(token, opts)).filter(Boolean);
  try { return new Intl.ListFormat(opts.locale || undefined, { style: 'long', type: 'conjunction' }).format(words); } catch { return words.join(', '); }
}

/** A run outcome's label. */
export function outcomeLabel(outcome, t) {
  return t(({ succeeded: 'outcomeSucceeded', failed: 'outcomeFailed', delivery: 'outcomeDelivery', stopped: 'outcomeStopped', missed: 'outcomeMissed', running: 'outcomeRunning' })[outcome] || 'outcomeUnknown');
}

/**
 * What a list row says on the right, and its tone: { text, tone: 'danger'|'warn'|'accent'|'ok'|'neutral', status }.
 * pending: { phase: 'starting'|'stopping' } while Capiz's own Run now / Stop is in flight.
 */
export function rowMeta(job, { t, locale, now = Date.now(), pending = null } = {}) {
  const status = statusOf(job, now);
  const when = (ms) => whenText(ms, { now, locale, t });
  if (pending?.phase === 'stopping' && status.running) return { text: t('metaStopping'), tone: 'accent', status };
  if (status.running) return { text: t('metaRunning'), tone: 'accent', status };
  if (pending?.phase === 'starting') return { text: t('metaStarting'), tone: 'accent', status };
  if (status.attention === 'failed') {
    const at = Number.isFinite(Number(Date.parse(job.latest?.finished_at || ''))) ? Date.parse(job.latest.finished_at) : job.lastRunAt;
    return { text: Number.isFinite(at) ? t('metaFailed', { when: when(at) }) : t('metaFailedNoTime'), tone: 'danger', status };
  }
  if (status.attention === 'delivery') {
    const at = Number.isFinite(Date.parse(job.latest?.finished_at || '')) ? Date.parse(job.latest.finished_at) : job.lastRunAt;
    return { text: Number.isFinite(at) ? t('metaDelivery', { when: when(at) }) : t('metaDeliveryNoTime'), tone: 'warn', status };
  }
  // Next and due times use the routine's own time zone when it has one, so they match its schedule words.
  const zoned = (ms) => whenText(ms, { now, locale, t, zone: job.timezone || undefined });
  if (status.attention === 'overdue') return { text: t('metaOverdue', { when: zoned(job.nextRunAt) }), tone: 'warn', status };
  if (status.finished) return { text: Number.isFinite(job.lastRunAt) ? t('metaFinishedAt', { when: when(job.lastRunAt) }) : t('metaFinished'), tone: 'neutral', status };
  if (status.paused) return { text: t('metaPaused'), tone: 'neutral', status };
  if (Number.isFinite(job.nextRunAt)) return { text: t('metaNext', { when: zoned(job.nextRunAt) }), tone: 'neutral', status };
  return { text: t('metaNoNext'), tone: 'neutral', status };
}
