// F0a: format.mjs tests (BUILD-PLAN §4.8).
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const fmt = await import(new URL('studio/format.mjs', WEB).href);

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);

test('toMs reads seconds, milliseconds, ISO strings and Dates', () => {
  assert.equal(fmt.toMs(1766220000), 1766220000000);
  assert.equal(fmt.toMs(1766220000.5), 1766220000500);
  assert.equal(fmt.toMs(1766220000000), 1766220000000);
  assert.equal(fmt.toMs('1766220000'), 1766220000000);
  assert.equal(fmt.toMs('2026-12-20T12:00:00Z'), NOW);
  assert.equal(fmt.toMs(new Date(NOW)), NOW);
  assert.ok(Number.isNaN(fmt.toMs(null)));
  assert.ok(Number.isNaN(fmt.toMs('')));
  assert.ok(Number.isNaN(fmt.toMs('not a date')));
  assert.ok(Number.isNaN(fmt.toMs(Number.POSITIVE_INFINITY)));
});

test('relTime picks the right unit, both directions', () => {
  const o = { now: NOW, locale: 'en' };
  assert.equal(fmt.relTime(NOW - 10_000, o), 'now');
  assert.equal(fmt.relTime(NOW - 2 * 60_000, o), '2 minutes ago');
  assert.equal(fmt.relTime(NOW + 3 * 3_600_000, o), 'in 3 hours');
  assert.equal(fmt.relTime(NOW - 26 * 3_600_000, o), 'yesterday');
  assert.equal(fmt.relTime(NOW - 5 * 86_400_000, o), '5 days ago');
  assert.equal(fmt.relTime(NOW - 60 * 86_400_000, o), '2 months ago');
  assert.equal(fmt.relTime(NOW - 400 * 86_400_000, o), 'last year');
  assert.equal(fmt.relTime((NOW - 120_000) / 1000, o), '2 minutes ago'); // epoch seconds
  assert.equal(fmt.relTime(null, o), '–');
  assert.equal(fmt.relTime(NOW - 2 * 60_000, { now: NOW, locale: 'de' }), 'vor 2 Minuten');
});

test('dateTime formats in the locale and styles', () => {
  assert.equal(fmt.dateTime(NOW, { locale: 'en-US', style: 'date', timeZone: 'UTC' }), 'Dec 20, 2026');
  assert.equal(fmt.dateTime(NOW, { locale: 'en-US', style: 'time', timeZone: 'UTC' }), '12:00 PM');
  assert.match(fmt.dateTime(NOW, { locale: 'en-US', timeZone: 'UTC' }), /^Dec 20, 2026, 12:00\sPM$/);
  assert.equal(fmt.dateTime('nope'), '–');
});

test('bytes are Finder-style (1000-based)', () => {
  assert.equal(fmt.bytes(980, { locale: 'en' }), '980 bytes');
  assert.equal(fmt.bytes(1500, { locale: 'en' }), '1.5 kB');
  assert.equal(fmt.bytes(1_500_000, { locale: 'en' }), '1.5 MB');
  assert.equal(fmt.bytes(17_179_869_184, { locale: 'en' }), '17 GB');
  assert.equal(fmt.bytes(48_200_000, { locale: 'en' }), '48 MB');
  assert.equal(fmt.bytes(-1), '–');
  assert.equal(fmt.bytes('x'), '–');
});

test('num, compact, pct', () => {
  assert.equal(fmt.num(3171, { locale: 'en' }), '3,171');
  assert.equal(fmt.num(3171, { locale: 'de' }), '3.171');
  assert.equal(fmt.num(null), '–');
  assert.equal(fmt.num(0, { locale: 'en' }), '0');
  assert.equal(fmt.compact(1_234_567, { locale: 'en' }), '1.2M');
  assert.equal(fmt.compact(950, { locale: 'en' }), '950');
  assert.equal(fmt.pct(0.42, { locale: 'en' }), '42%');
  assert.equal(fmt.pct(0.985, { locale: 'en', digits: 1 }), '98.5%');
  assert.equal(fmt.pct(undefined), '–');
});

test('duration in short and clock styles', () => {
  assert.equal(fmt.duration(42, { locale: 'en' }), '42 sec');
  assert.equal(fmt.duration(192, { locale: 'en' }), '3 min 12 sec');
  assert.equal(fmt.duration(180, { locale: 'en' }), '3 min');
  assert.equal(fmt.duration(7500, { locale: 'en' }), '2 hr 5 min');
  assert.equal(fmt.duration(273600, { locale: 'en' }), '3 days 4 hr');
  assert.equal(fmt.duration(72, { style: 'clock' }), '1:12');
  assert.equal(fmt.duration(3723, { style: 'clock' }), '1:02:03');
  assert.equal(fmt.duration(5, { style: 'clock' }), '0:05');
  assert.equal(fmt.duration(-1), '–');
});

test('list joins the locale way', () => {
  assert.equal(fmt.list(['a', 'b', 'c'], { locale: 'en' }), 'a, b, and c');
  assert.equal(fmt.list([], { locale: 'en' }), '');
});
