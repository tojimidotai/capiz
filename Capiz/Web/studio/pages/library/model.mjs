// Capiz › Library: what the page shows, from the index (pure; no DOM). Items from every indexed chat are
// joined with their chat, the same thing named in several chats is shown once (its newest mention, "also in N other
// chats"), then filtered by tab and search, sorted and grouped.

import { describeArtifactFile, artifactOpenOnComputerPolicy } from '../../../lib/artifact-actions.mjs';
import { collectItems } from './indexer.mjs';
import { hostOf } from './extract.mjs';

export const TABS = Object.freeze(['all', 'images', 'files', 'links']);
export const TAB_KIND = Object.freeze({ images: 'image', files: 'file', links: 'link' });
export const SORTS = Object.freeze(['newest', 'oldest', 'name', 'chat']);

function itemId(profile, sessionId, item) {
  return `${profile}/${sessionId}:${item.k}:${item.v}`;
}

/** A short name for a link without text: its path ("lamps/arc-desk-lamp"), else its host. */
export function linkName(host, path) {
  let tail = String(path || '').split(/[?#]/)[0].replace(/^\/+|\/+$/g, '');
  try { tail = decodeURIComponent(tail); } catch { /* keep as written */ }
  if (!tail) return host || '';
  return tail.length > 80 ? `…${tail.slice(-79)}` : tail;
}

/** One item as the page shows it. */
export function viewItem({ item, profile, sessionId, chat }) {
  const base = {
    id: itemId(profile, sessionId, item),
    kind: item.k,
    value: item.v,
    label: item.l || '',
    at: Number(item.t) || Number(chat?.la) || 0,
    profile,
    sessionId,
    chatTitle: chat?.ti || '',
    tool: item.tn || '',
    remoteImage: Boolean(item.ri),
    alsoIn: [],
  };
  if (item.k === 'link') {
    const host = hostOf(item.v);
    let path = '';
    try { const url = new URL(item.v); path = `${url.pathname === '/' ? '' : url.pathname}${url.search}`; } catch { /* keep empty */ }
    return { ...base, name: base.label || linkName(host, path) || item.v, host, path, ext: '', badge: '', fileKind: 'link' };
  }
  const described = describeArtifactFile(item.v);
  const policy = artifactOpenOnComputerPolicy(item.v);
  return {
    ...base,
    name: described.name,
    caption: base.label && base.label !== described.name ? base.label : '',
    ext: described.extension,
    badge: described.badge,
    fileKind: described.kind,
    family: described.family,
    blocked: policy.blocked,
    host: '',
  };
}

/**
 * Every item of the chosen agents, newest mention first; one entry per kind+value (the others are listed in
 * `alsoIn`). profiles: names, or null for every agent in the index.
 */
export function buildItems(index, { profiles = null } = {}) {
  const raw = collectItems(index, { profiles }).map(viewItem);
  raw.sort((a, b) => (b.at - a.at) || a.id.localeCompare(b.id));
  const byKey = new Map();
  const out = [];
  for (const item of raw) {
    const key = `${item.kind}\u0000${item.value}`;
    const first = byKey.get(key);
    if (first) {
      if (!first.alsoIn.some((entry) => entry.profile === item.profile && entry.sessionId === item.sessionId)
        && !(first.profile === item.profile && first.sessionId === item.sessionId)) {
        first.alsoIn.push({ profile: item.profile, sessionId: item.sessionId, chatTitle: item.chatTitle, at: item.at });
      }
      continue;
    }
    byKey.set(key, item);
    out.push(item);
  }
  return out;
}

function fold(text) {
  return String(text || '').toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

/** Items matching every word of the search (name, label, path or link, host, chat title, agent, tool). */
export function searchItems(items, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((item) => {
    const hay = fold([item.name, item.label, item.value, item.host, item.chatTitle, item.profile, item.tool, item.badge].join('\n'));
    return words.every((word) => hay.includes(word));
  });
}

/** Items of one tab. */
export function filterTab(items, tab) {
  const kind = TAB_KIND[tab];
  return kind ? items.filter((item) => item.kind === kind) : items;
}

/** Counts per tab (after search). */
export function tabCounts(items) {
  const counts = { all: items.length, images: 0, files: 0, links: 0 };
  for (const item of items) {
    if (item.kind === 'image') counts.images += 1;
    else if (item.kind === 'file') counts.files += 1;
    else if (item.kind === 'link') counts.links += 1;
  }
  return counts;
}

/** Sorted copy. newest | oldest | name (A to Z, then newest) | chat (chat title, then newest). */
export function sortItems(items, sort = 'newest', { locale } = {}) {
  const list = items.slice();
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const newest = (a, b) => (b.at - a.at) || a.id.localeCompare(b.id);
  if (sort === 'oldest') list.sort((a, b) => (a.at - b.at) || a.id.localeCompare(b.id));
  else if (sort === 'name') list.sort((a, b) => collator.compare(a.name, b.name) || newest(a, b));
  else if (sort === 'chat') list.sort((a, b) => collator.compare(a.chatTitle || '\uffff', b.chatTitle || '\uffff') || a.sessionId.localeCompare(b.sessionId) || newest(a, b));
  else list.sort(newest);
  return list;
}

function dayStart(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * The date bucket of a time, relative to `now`: today | yesterday | week (the last 7 days) | month (this calendar
 * month) | 'm:YYYY-MM' (an earlier month) | 'unknown'.
 */
export function dateBucket(ms, now = Date.now()) {
  if (!ms) return 'unknown';
  const today = dayStart(now);
  const day = dayStart(ms);
  if (day >= today) return 'today';
  if (day >= today - 86_400_000 * 1.5 && day < today) return 'yesterday';
  if (day > today - 86_400_000 * 7) return 'week';
  const a = new Date(ms);
  const b = new Date(now);
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) return 'month';
  return `m:${a.getFullYear()}-${String(a.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Sections for display: by date for newest/oldest, by chat for 'chat', one section for 'name'.
 * Returns [{ key, kind: 'date'|'chat'|'all', bucket?, chat?: { profile, sessionId, title }, items }].
 */
export function groupItems(items, sort = 'newest', now = Date.now()) {
  const sections = [];
  const byKey = new Map();
  for (const item of items) {
    let key;
    let meta;
    if (sort === 'name') { key = 'all'; meta = { kind: 'all' }; }
    else if (sort === 'chat') { key = `c:${item.profile}/${item.sessionId}`; meta = { kind: 'chat', chat: { profile: item.profile, sessionId: item.sessionId, title: item.chatTitle } }; }
    else { const bucket = dateBucket(item.at, now); key = `d:${bucket}`; meta = { kind: 'date', bucket }; }
    let section = byKey.get(key);
    if (!section) {
      section = { key, ...meta, items: [] };
      byKey.set(key, section);
      sections.push(section);
    }
    section.items.push(item);
  }
  return sections;
}

/** The item after/before `id` in display order (keyboard moves in the inspector). */
export function neighbour(items, id, step = 1) {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return null;
  return items[index + step] || null;
}
