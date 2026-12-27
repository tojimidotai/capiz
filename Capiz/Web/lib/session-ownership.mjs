// Capiz: native builds group chats made on this Mac under one label.
import { IS_CAPIZ } from './studio-native.mjs';

export const SESSION_SURFACE_SOURCES = Object.freeze({
  SIDE_PANEL: 'hermes_browser',
  FULL_TAB: 'hermes_web',
});

function clean(value = '') {
  return String(value || '').trim();
}

function normalized(value = '') {
  return clean(value).toLowerCase();
}

function sessionObject(session) {
  return session && typeof session === 'object' ? session : {};
}

export function sessionMessageCount(session = {}) {
  const value = sessionObject(session);
  const direct = [value.message_count, value.messageCount, value.messages_count]
    .map(Number)
    .find((value) => Number.isInteger(value) && value >= 0);
  if (direct !== undefined) return direct;
  if (Array.isArray(value.messages)) return value.messages.length;
  return null;
}

const SESSION_SOURCE_LABELS = Object.freeze({
  api: 'API',
  api_server: 'API',
  bot_room: 'Bot Room',
  cli: 'CLI',
  cron: 'Cron',
  dashboard: 'Dashboard',
  desktop: 'Hermes Desktop',
  gui: 'Hermes Desktop',
  hermes_browser: 'Hermes Browser Extension',
  hermes_web: 'Hermes Web',
  local: 'Hermes Desktop / TUI / CLI',
  telegram: 'Telegram',
  tui: 'TUI',
  webui: 'Hermes Web',
});

// Capiz: chats started here, in Hermes Desktop, the TUI or the CLI all live in this Mac's
// Hermes, so the sidebar files them under one group instead of 'Hermes Desktop / TUI / CLI' (and a
// transient separate 'Hermes Desktop' group while a desktop-sourced chat runs). Other sources
// (Telegram, Cron, API, …) keep their own labels.
const STUDIO_LOCAL_SOURCES = new Set(['local', 'desktop', 'gui', 'tui', 'cli', 'hermes_browser']);
export const STUDIO_LOCAL_SOURCE_LABEL = 'On this Mac';
// Capiz: names that read inside a sentence ("Started in {source}") for those sources.
const STUDIO_FOREIGN_SOURCE_LABELS = Object.freeze({
  local: 'another Hermes app on this Mac',
  hermes_browser: 'Capiz',
  cron: 'a routine',
  api: 'an app using the API server',
  api_server: 'an app using the API server',
});

// Capiz (rev-ux-6, DESIGN §7 vocabulary): chats a routine ran are "Routines"; chats that came in through the
// API server are "API server".
const STUDIO_SOURCE_LABELS = Object.freeze({
  cron: 'Routines',
  api: 'API server',
  api_server: 'API server',
});

export function knownSessionSourceLabel(source = '', { native = IS_CAPIZ } = {}) {
  const key = normalized(source);
  if (native && STUDIO_LOCAL_SOURCES.has(key)) return STUDIO_LOCAL_SOURCE_LABEL;
  if (native && STUDIO_SOURCE_LABELS[key]) return STUDIO_SOURCE_LABELS[key];
  return SESSION_SOURCE_LABELS[key] || '';
}

export function foreignSessionSourceLabel(session = {}, { native = IS_CAPIZ } = {}) {
  const value = sessionObject(session);
  if (native) {
    // Capiz: the group label 'On this Mac' doesn't read in a sentence; name the app.
    const key = normalized(value.source);
    const named = STUDIO_FOREIGN_SOURCE_LABELS[key] || SESSION_SOURCE_LABELS[key];
    if (named) return named;
  }
  return knownSessionSourceLabel(value.source, { native }) || clean(value.sourceLabel || value.source) || 'another Hermes surface';
}

// Ids the side panel's surfaces mint: its own chats and Hermes Assist drafts
// (background.js assistSessionId). Over the API server these sessions are stored
// as api_server, so the id is what marks them as the Browser's.
export function isSidePanelSessionId(sessionId = '') {
  const id = normalized(sessionId);
  return id === 'hermes-browser-extension'
    || id.startsWith('hermes-browser-extension-')
    || id.startsWith('hermes-assist-');
}

export function sessionOwnedBySurface(session = {}, expectedSource = '') {
  const value = sessionObject(session);
  const sessionId = normalized(value.id);
  const source = normalized(value.source);
  const expected = normalized(expectedSource);
  if (!sessionId || !expected) return false;
  if (source === expected || source === 'hermes_bot_mode' || source === 'bot_mode') return true;
  if (sessionId.startsWith('canonical_') || sessionId.startsWith('bot_') || sessionId.startsWith('room-')) return true;
  if (expected === SESSION_SURFACE_SOURCES.SIDE_PANEL) return isSidePanelSessionId(sessionId);
  if (expected === SESSION_SURFACE_SOURCES.FULL_TAB) {
    return sessionId.startsWith('hermes-web-');
  }
  return false;
}

export function requiresSessionOwnershipConfirmation({
  session = {},
  expectedSource = '',
  approvedSessionIds = [],
} = {}) {
  const value = sessionObject(session);
  const sessionId = clean(value.id);
  if (!sessionId || sessionOwnedBySurface(value, expectedSource)) return false;
  if (approvedSessionIds instanceof Set) return !approvedSessionIds.has(sessionId);
  return !Array.from(approvedSessionIds || []).some((id) => clean(id) === sessionId);
}

export function sessionOwnershipNotice({ session = {}, expectedSource = '' } = {}) {
  const sourceLabel = foreignSessionSourceLabel(session);
  const count = sessionMessageCount(session);
  const countDetail = count === null
    ? 'Its message count is unavailable.'
    : count === 1
      ? 'It already contains 1 message.'
      : `It already contains ${count} messages.`;
  const newChatLabel = normalized(expectedSource) === SESSION_SURFACE_SOURCES.FULL_TAB
    ? 'New Hermes Web chat'
    : 'New chat';
  return Object.freeze({
    sourceLabel,
    messageCount: count,
    title: `${sourceLabel} session selected`,
    detail: `${countDetail} Two apps writing to the same session can overwrite or reorder each other’s updates. Start a new chat, or continue here intentionally.`,
    newChatLabel,
  });
}
