// Capiz, Stage 3 (C1 s3-core1): the team model, app.status, notice text and small schedulers at the end of this
// file build on these pure modules (no DOM at import time).
import { buildNotification, notifyName, previewText } from './notify-text.mjs';
import { cleanDisplayName, graphemes, HUE_IDS, isUnseen, PROFILE_ID_RE } from './team-model.mjs';

export const BOT_CHAT_TITLE = 'Bot Chat';
const BOT_MODE_ROUTE_VERSION = 1;
const DEFAULT_ACTIVITY_WINDOW_MS = 90_000;

function clean(value) {
  return String(value ?? '').trim();
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function finiteNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function timestampMs(value) {
  if (typeof value === 'string') {
    const parsedDate = Date.parse(value);
    if (!Number.isNaN(parsedDate) && parsedDate > 0) return parsedDate;
  }
  const parsed = finiteNumber(value, 0);
  return parsed > 0 && parsed < 1_000_000_000_000 ? parsed * 1000 : parsed;
}

// Desktop-parity relative stamp: "now", "5m ago", "2h ago", "3d ago" — matches
// the desktop roster's recency column.
export function relativeTimeFromTs(ts, now = Date.now()) {
  const stamp = finiteNumber(ts, 0);
  if (stamp <= 0) return '';
  const delta = Math.max(0, Math.max(0, finiteNumber(now, Date.now())) - stamp);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (delta < minute) return 'now';
  if (delta < hour) return `${Math.floor(delta / minute)}m ago`;
  if (delta < day) return `${Math.floor(delta / hour)}h ago`;
  return `${Math.floor(delta / day)}d ago`;
}

function canonicalSession(value) {
  if (value == null) {
    return {
      title: BOT_CHAT_TITLE,
      durableId: '',
      resolvedRuntimeId: '',
      preview: '',
      startedAt: 0,
      lastActive: 0,
      messageCount: 0,
      status: 'missing',
    };
  }
  const row = asObject(value);
  const durableId = clean(row.id || row.durableId);
  const resolvedRuntimeId = clean(row.resolved_id || row.resolvedId || durableId);
  const rootTitle = clean(row.root_title || row.rootTitle);
  const title = clean(row.title);
  const titleMatches = !rootTitle || rootTitle === BOT_CHAT_TITLE || title === BOT_CHAT_TITLE || title.includes(BOT_CHAT_TITLE) || !title;
  return {
    title: BOT_CHAT_TITLE,
    durableId,
    resolvedRuntimeId,
    preview: clean(row.preview).slice(0, 240),
    startedAt: finiteNumber(row.started_at ?? row.startedAt, 0),
    lastActive: finiteNumber(row.last_active ?? row.lastActive, 0),
    messageCount: Math.max(0, Math.floor(finiteNumber(row.message_count ?? row.messageCount, 0))),
    status: durableId && resolvedRuntimeId && (titleMatches || row.status === 'ready') ? 'ready' : (row.status === 'ready' ? 'ready' : 'mismatch'),
  };
}

function metadataForProfile(profile) {
  const uiMeta = asObject(profile.ui_meta);
  const botMeta = asObject(uiMeta['hermes-bots']);
  const revisions = asObject(profile.ui_meta_revisions);
  const image = typeof botMeta.image === 'string' ? botMeta.image.trim() : '';
    return {
      title: clean(botMeta.title || profile.title),
      // Desktop persists image as a data URL; keep the HBE avatar envelope that
      // the renderers already consume while accepting the canonical field.
      avatar: image
        ? { image }
        : botMeta.avatar && typeof botMeta.avatar === 'object' ? botMeta.avatar : null,
      // Classic shape selections the desktop picker writes (shape + color).
      shape: clean(botMeta.shape),
      color: clean(botMeta.color),
      revision: Math.max(0, Math.floor(finiteNumber(revisions['hermes-bots'], 0))),
    };
}

export function botModeRouteKey({ connectionId = '', gatewayUrl = '', transport = '', profile = '' } = {}) {
  const source = clean(connectionId || gatewayUrl);
  const selectedProfile = clean(profile);
  if (!source || !selectedProfile) return '';
  return `bot-route-v${BOT_MODE_ROUTE_VERSION}:${JSON.stringify([clean(transport), source, selectedProfile])}`;
}

export function scopedBotSessionKey({ routeKey = '', durableSessionId = '' } = {}) {
  const route = clean(routeKey);
  const session = clean(durableSessionId);
  return route && session ? `${route}::${session}` : '';
}

export function botModeSessionParams(profile, params = {}) {
  const selectedProfile = clean(profile);
  if (!selectedProfile) throw new Error('A verified Hermes profile is required.');
  return { ...asObject(params), profile: selectedProfile };
}

export function shouldUseBotDashboardTransport({ gatewayMode = '', source = '', transport = '' } = {}) {
  if (clean(transport).toLowerCase() === 'dashboard-ws') return true;
  if (clean(gatewayMode).toLowerCase() === 'remote-dashboard') return true;
  return ['hermes_bot_mode', 'hermes_bot_group'].includes(clean(source).toLowerCase());
}

export function canSwitchBotProfile({ running = false, currentProfile = '', selectedProfile = '' } = {}) {
  const selected = clean(selectedProfile);
  if (!selected) return { allowed: false, reason: 'profile-required' };
  if (running) return { allowed: false, reason: 'turn-active' };
  if (selected === clean(currentProfile)) return { allowed: true, reason: 'already-selected' };
  return { allowed: true, reason: 'new-session-required' };
}

export function botModeAvailability({ enabled = false, authenticated = false, rosterRead = false } = {}) {
  if (!enabled) return { state: 'off', shouldProbe: false };
  if (!authenticated) return { state: 'authentication-required', shouldProbe: false };
  if (!rosterRead) return { state: 'runtime-update-required', shouldProbe: false };
  return { state: 'loading', shouldProbe: true };
}

export function normalizeBotProfileList(payload = {}, {
  sourceId = 'current',
  now = Date.now(),
  activityWindowMs = DEFAULT_ACTIVITY_WINDOW_MS,
} = {}) {
  const source = clean(sourceId) || 'current';
  const rawRows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.profiles)
      ? payload.profiles
      : Array.isArray(payload?.data?.profiles)
        ? payload.data.profiles
        : [];
  const rows = [];
  const seen = new Set();
  for (const raw of rawRows) {
    const profile = asObject(raw);
    const profileName = clean(profile.name);
    if (!profileName || seen.has(profileName)) continue;
    seen.add(profileName);
    const meta = metadataForProfile(profile);
    const botMetaTitle = clean(meta.title);
    const canonical = canonicalSession(profile.canonical_session);
    const lastSession = canonicalSession(profile.last_session);
    const activitySession = canonical.lastActive >= lastSession.lastActive ? canonical : lastSession;
    const lastActive = activitySession.lastActive;
    const activeNow = lastActive > 0
      && Math.max(0, finiteNumber(now, Date.now()) - timestampMs(lastActive)) <= Math.max(0, finiteNumber(activityWindowMs, DEFAULT_ACTIVITY_WINDOW_MS));
    // Desktop roster row parity: the Bot's own bot-meta title/handle plus the
    // last Bot Chat preview and relative recency. canonical_session.preview /
    // last_active come straight from the gateway profiles.list row.
    const previewText = clean(activitySession.preview || canonical.preview || lastSession.preview);
    const rawLastActive = Number(timestampMs(lastActive)) || 0;
    rows.push({
      rosterKey: `${source}::${profileName}`,
      sourceId: source,
      profileName,
      // Desktop Bot Mode display precedence: ui_meta title (the Bot's chosen
      // name, e.g. "Roxas" for profile "default") first, then the profile's
      // display_name, then the canonical persona name if "default".
      displayName: clean(botMetaTitle || profile.display_name || profile.displayName || (profileName === 'default' ? 'Hermes' : profileName.charAt(0).toUpperCase() + profileName.slice(1))),
      title: meta.title || '',
      description: clean(profile.description).slice(0, 500),
      provider: clean(profile.provider),
      model: clean(profile.model),
      skillCount: Math.max(0, Math.floor(finiteNumber(profile.skill_count ?? profile.skillCount, 0))),
      hasAvatar: profile.has_avatar === true,
            avatar: meta.avatar,
            shape: meta.shape,
            color: meta.color,
            metadataRevision: meta.revision,
      // Capiz (Stage 3): the few ui_meta fields the picture rules read (team/identity.mjs resolvePicture).
      studioUiMeta: studioPictureMeta(profile.ui_meta),
      canonical,
      preview: previewText,
      lastActive,
      activity: {
        lastActive,
        lastActiveText: rawLastActive ? relativeTimeFromTs(rawLastActive, now) : '',
        activeNow,
        unread: 0,
        attention: canonical.status === 'mismatch',
      },
    });
  }
  return {
    protocolAvailable: payload?.bot_mode_protocol === true,
    rows,
  };
}

export function botProfileRowsToHermesProfiles(rows = [], selectedProfile = '') {
  const activeProfile = clean(selectedProfile);
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => clean(row?.profileName))
    .map((row) => ({
      name: clean(row.profileName),
      active: activeProfile ? clean(row.profileName) === activeProfile : false,
      model: clean(row.model),
      provider: clean(row.provider),
      description: clean(row.description),
      gatewayRunning: Boolean(row.gatewayRunning),
      skillCount: Math.max(0, Number(row.skillCount) || 0),
    }));
}

// ---------------------------------------------------------------------------
// Group chats vs agent profiles
//
// Group chats (e.g. the "Browser launch room" synced from hermes-bots-groups)
// are NOT agent profiles. They must never enter the profile roster, the
// settings profile picker, or the startup "profiles loaded" count. These
// helpers partition a roster payload into agent rows and group-chat rows and
// normalize the released bounded group projection for the Bot Mode deck.
// ---------------------------------------------------------------------------

const GROUP_PROJECTION_MAX_CHARS = 48_000;
const GROUP_PROJECTION_MAX_MESSAGES = 16;
const GROUP_PROJECTION_MAX_TEXT_CHARS = 1_200;
const GROUP_PROJECTION_MAX_IMAGE_CHARS = 24_000;
const GROUP_MEMBER_MIN = 2;
const GROUP_MEMBER_MAX = 6;

function isGroupChatEntry(raw) {
  const entry = asObject(raw);
  const type = clean(entry.type || entry.kind || entry.entry_type || entry.entity_type).toLowerCase();
  if (type === 'group' || type === 'group_chat' || type === 'groupchat') return true;
  if (entry.is_group === true || entry.is_group_chat === true || entry.isGroupChat === true) return true;
  // A members roster without provider/model is a group projection, not a
  // runnable agent profile.
  const hasMembers = Array.isArray(entry.members) && entry.members.length > 0;
  const hasRuntime = Boolean(clean(entry.provider) || clean(entry.model) || entry.canonical_session || entry.worker_session);
  return hasMembers && !hasRuntime;
}

function normalizeGroupChatMembers(value) {
  const raw = Array.isArray(value)
    ? value
    : value && typeof value === 'object'
      ? Object.keys(value).filter((key) => value[key])
      : [];
  const members = [];
  const seen = new Set();
  for (const entry of raw) {
    const name = clean(typeof entry === 'string' ? entry : asObject(entry).name || asObject(entry).profile).toLowerCase();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    members.push(name);
  }
  return members;
}

function groupChatSession(value) {
  const row = asObject(value);
  const durableId = clean(row.id || row.session_id || row.sessionId);
  return {
    title: clean(row.title),
    durableId,
    resolvedRuntimeId: clean(row.resolved_id || row.resolvedId || durableId),
    preview: clean(row.preview).slice(0, 240),
    startedAt: finiteNumber(row.started_at ?? row.startedAt, 0),
    lastActive: finiteNumber(row.last_active ?? row.lastActive, 0),
    messageCount: Math.max(0, Math.floor(finiteNumber(row.message_count ?? row.messageCount, 0))),
    status: durableId ? 'ready' : 'missing',
  };
}

function normalizeGroupChatMessages(value) {
  return (Array.isArray(value) ? value : [])
    .map((raw) => {
      const message = asObject(raw);
      const from = asObject(message.from);
      const text = clean(message.text).slice(0, GROUP_PROJECTION_MAX_TEXT_CHARS);
      const at = finiteNumber(message.at, 0);
      if (!text || !at) return null;
      const rawName = clean(from.name).slice(0, 128);
      // Synced desktop logs carry raw profile names ("default"). "default" is
      // never a display identity: map it to the canonical primary bot name.
      const memberName = rawName;
      return {
        id: clean(message.id).slice(0, 160),
        from: {
          kind: clean(from.kind) === 'user' ? 'user' : 'member',
          name: memberName,
          source: clean(from.source).slice(0, 128),
        },
        text,
        at,
        thread: clean(message.thread).slice(0, 128),
      };
    })
    .filter(Boolean)
    .slice(-GROUP_PROJECTION_MAX_MESSAGES);
}

export function groupProjectionMessagesForDisplay(row = {}) {
  const raw = Array.isArray(asObject(row).messages) ? asObject(row).messages : [];
  // Display-only room events (per-room model-change lines) are never part of
  // the shared projection; drop them before normalization.
  const projected = raw.filter((message) => {
    const entry = asObject(message);
    const kind = clean(entry.kind || entry.display_kind).toLowerCase();
    return kind !== 'room-event' && kind !== 'room_event' && clean(entry.role).toLowerCase() !== 'system';
  });
  return normalizeGroupChatMessages(projected)
    .map((message) => ({
      role: message.from.kind === 'user' ? 'user' : 'assistant',
      content: message.text,
      ts: message.at,
      // Thread id rides along so the threads view can group the log; display
      // labels are already normalized (never "default") by the normalizer.
      thread: message.thread,
      roleLabel: message.from.kind === 'user' ? message.from.name : capitalizeMemberName(message.from.name),
      // The additive speaker is the real profile name (identity header / B1).
      // User rows carry none.
      ...(message.from.kind === 'user' ? {} : { speaker: message.from.name }),
    }));
}

// Group reply labels read like desktop: "Roxas", "Naminé", "Riku" — never a
// raw lowercase profile slug.
function capitalizeMemberName(name) {
  const value = clean(name);
  if (!value) return 'Hermes';
  
  
  
  return value.charAt(0).toUpperCase() + value.slice(1);
}

// Desktop-parity thread grouping: the room log is a flat list where each entry
// carries a `thread` id. Group entries by thread, preserve first-appearance
// order, and expose reply counts + latest activity per thread.
export function groupThreadsFromProjection(row = {}) {
  const messages = normalizeGroupChatMessages(asObject(row).messages);
  const threads = [];
  const byId = new Map();
  for (const message of messages) {
    const threadId = clean(message.thread) || 'main';
    let thread = byId.get(threadId);
    if (!thread) {
      thread = { id: threadId, root: message, replies: [], latestAt: message.at };
      byId.set(threadId, thread);
      threads.push(thread);
    } else {
      thread.replies.push(message);
      thread.latestAt = Math.max(thread.latestAt, message.at);
    }
  }
  return threads;
}

export function groupThreadMenuEntries(row = {}) {
  const source = asObject(row);
  const roomId = clean(source.roomId || source.id || source.name) || 'group';
  const roomLabel = clean(source.displayName || source.display_name || source.name || roomId);
  return groupThreadsFromProjection(source).map((thread) => {
    const rootText = clean(thread.root?.text);
    const fallbackText = clean(thread.replies.at(-1)?.text);
    const preview = rootText || fallbackText;
    const title = thread.id === 'main' ? 'Main room' : (rootText || `Thread ${thread.id}`);
    return {
      id: `bot-thread:${roomId}:${thread.id}`,
      roomId,
      roomLabel,
      threadId: thread.id,
      title: title.slice(0, 160),
      preview: preview.slice(0, 240),
      source: 'hermes_bot_group_threads',
      sourceLabel: 'Group Chat Threads',
      messageCount: 1 + thread.replies.length,
      replyCount: thread.replies.length,
      lastActive: thread.latestAt,
    };
  });
}

// Leaving Bot Mode while a group room is mid-reply must not wait out the
// typing loop or abort it. The room keeps running detached; a solo Bot Chat
// turn still owns the writer and stays blocked.
export function botModeLeaveDecision({
  engaged = false,
  groupTurnLive = false,
  canLeave = true,
} = {}) {
  if (!engaged) return { action: 'noop' };
  if (groupTurnLive) return { action: 'detach-group' };
  if (!canLeave) return { action: 'blocked' };
  return { action: 'leave' };
}

export function botModeExitStateForRegularSession(settings = {}, fallbackProfile = '') {
  const current = asObject(settings);
  const remoteDashboardSession = asObject(current.remoteDashboardSession);
  return {
    returnProfile: clean(current.botModeReturnProfile || fallbackProfile),
    nextSettings: {
      ...current,
      botModeSelectedProfile: '',
      botModeReturnProfile: '',
      sessionId: '',
      pendingProfileContextHandoff: '',
      pendingProfileContextHandoffSessionId: '',
      extensionPreferredModel: null,
      extensionPreferredModelOptions: null,
      remoteDashboardSession: {
        ...remoteDashboardSession,
        storedSessionId: '',
      },
    },
  };
}

function projectedGroupChatEntries(profiles = []) {
  const entries = [];
  for (const rawProfile of Array.isArray(profiles) ? profiles : []) {
    const profile = asObject(rawProfile);
    // Desktop writes the group projection under its own ui_meta key on the
    // default profile; older builds also mirrored it at the top level.
    const uiMeta = asObject(profile.ui_meta);
    let snapshot = asObject(uiMeta['hermes-bots-groups']);
    if (finiteNumber(snapshot.version, 0) !== 3) {
      // Fallback: some runtimes mirror the projection at the payload root.
      snapshot = asObject(asObject(profile)['hermes-bots-groups']);
    }
    if (finiteNumber(snapshot.version, 0) !== 3) continue;
    let snapshotSize = 0;
    try {
      snapshotSize = JSON.stringify(snapshot).length;
    } catch {
      snapshotSize = GROUP_PROJECTION_MAX_CHARS + 1;
    }
    if (snapshotSize > GROUP_PROJECTION_MAX_CHARS) continue;
    const rooms = asObject(snapshot.rooms);
    const deleted = asObject(snapshot.deleted);
    for (const [roomKey, rawRoom] of Object.entries(rooms)) {
      const room = asObject(rawRoom);
      const revision = Math.max(0, Math.floor(finiteNumber(room.revision, 0)));
      const deletedRevision = deleted[roomKey];
      if (roomKey.startsWith('id:') && deletedRevision != null) continue;
      if (deletedRevision != null && finiteNumber(deletedRevision, 0) >= revision) continue;
      const messages = normalizeGroupChatMessages(room.log);
      const members = normalizeGroupChatMembers(room.members);
      entries.push({
        id: clean(room.roomId || roomKey.replace(/^(?:id|name):/, '')),
        roomId: clean(room.roomId),
        roomKey,
        type: 'group',
        display_name: clean(room.name),
        title: `${members.length} member${members.length === 1 ? '' : 's'} · synced projection`,
        members: room.members,
        image: typeof room.image === 'string' ? room.image.slice(0, GROUP_PROJECTION_MAX_IMAGE_CHARS) : null,
        revision,
        messages,
        last_active: messages.reduce((latest, message) => Math.max(latest, message.at), 0),
      });
    }
  }
  return entries;
}

export function normalizeGroupChatList(payload = {}, { sourceId = 'current', now = Date.now(), activityWindowMs = DEFAULT_ACTIVITY_WINDOW_MS } = {}) {
  const source = clean(sourceId) || 'current';
  const rawRows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.group_chats)
      ? payload.group_chats
      : Array.isArray(payload?.groups)
        ? payload.groups
        : Array.isArray(payload?.data?.group_chats)
          ? payload.data.group_chats
          : [];
  const rows = [];
  const seen = new Set();
  for (const raw of rawRows) {
    if (!isGroupChatEntry(raw)) continue;
    const entry = asObject(raw);
    const id = clean(entry.roomId || entry.id || entry.name).toLowerCase();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const displayName = clean(entry.display_name || entry.displayName || entry.title || id);
    const members = normalizeGroupChatMembers(entry.members);
    if (members.length < GROUP_MEMBER_MIN || members.length > GROUP_MEMBER_MAX) continue;
    const messages = normalizeGroupChatMessages(entry.messages || entry.log);
    const canonical = groupChatSession(entry.canonical_session ?? entry.session ?? null);
    const rawAgeMs = entry.age_ms ?? entry.ageMs;
    const ageDerivedLastActive = rawAgeMs == null ? 0 : finiteNumber(now, Date.now()) - finiteNumber(rawAgeMs, 0);
    const lastActive = Math.max(
      canonical.lastActive,
      finiteNumber(entry.last_active ?? entry.lastActive, 0),
      ageDerivedLastActive,
    );
    const activeNow = lastActive > 0
      && Math.max(0, finiteNumber(now, Date.now()) - timestampMs(lastActive)) <= Math.max(0, finiteNumber(activityWindowMs, DEFAULT_ACTIVITY_WINDOW_MS));
    rows.push({
      rosterKey: `${source}::group::${id}`,
      sourceId: source,
      id,
      profileName: id,
      type: 'group',
      displayName,
      title: clean(entry.title) || `${members.length} member${members.length === 1 ? '' : 's'} · synced projection`,
      description: clean(entry.description).slice(0, 500),
      members,
      image: typeof entry.image === 'string' ? entry.image.slice(0, GROUP_PROJECTION_MAX_IMAGE_CHARS) : null,
      revision: Math.max(0, Math.floor(finiteNumber(entry.revision, 0))),
      roomKey: clean(entry.roomKey),
      messages,
      canonical,
      activity: {
        lastActive,
        activeNow,
        unread: 0,
        attention: false,
      },
    });
  }
  return rows;
}

export function splitBotRosterRows(payload = {}, options = {}) {
  const rawRows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.profiles)
      ? payload.profiles
      : Array.isArray(payload?.data?.profiles)
        ? payload.data.profiles
        : [];
  const agentPayload = rawRows.filter((raw) => !isGroupChatEntry(raw));
  const normalized = normalizeBotProfileList(agentPayload, options);
  const groupChats = [
    ...normalizeGroupChatList(rawRows, options),
    ...normalizeGroupChatList(payload, options),
    ...normalizeGroupChatList(projectedGroupChatEntries(rawRows), options),
  ];
  return {
    protocolAvailable: normalized.protocolAvailable,
    agents: normalized.rows,
    groupChats: mergeGroupChatLists(groupChats),
  };
}

export function mergeGroupChatLists(...lists) {
  const merged = new Map();
  const hasRealSyncedRooms = lists.some((list) =>
    Array.isArray(list) && list.some((row) => row && row.type === 'group' && row.sourceId && row.sourceId !== 'canonical')
  );

  for (const list of lists) {
    for (const row of Array.isArray(list) ? list : []) {
      if (!row || row.type !== 'group' || !row.id || clean(row.sourceId).toLowerCase() === 'device') continue;
      // If we have real synced rooms from the connected runtime, drop synthetic canonical fallback rooms
      if (hasRealSyncedRooms && row.sourceId === 'canonical') continue;

      const normalizedName = clean(row.displayName || row.name || '').toLowerCase();
      const normalizedRoomId = clean(row.roomId || '').toLowerCase();
      const normalizedRoomKey = clean(row.roomKey || '').toLowerCase().replace(/^(?:id|name):/, '');
      const normalizedId = clean(row.id || '').toLowerCase().replace(/^(?:id|name):/, '');

      let matchKey = null;
      for (const [key, existing] of merged.entries()) {
        const existingName = clean(existing.displayName || existing.name || '').toLowerCase();
        const existingRoomId = clean(existing.roomId || '').toLowerCase();
        const existingRoomKey = clean(existing.roomKey || '').toLowerCase().replace(/^(?:id|name):/, '');
        const existingId = clean(existing.id || '').toLowerCase().replace(/^(?:id|name):/, '');

        if (normalizedId && existingId === normalizedId) { matchKey = key; break; }
        if (normalizedRoomId && existingRoomId && existingRoomId === normalizedRoomId) { matchKey = key; break; }
        if (normalizedRoomKey && existingRoomKey && existingRoomKey === normalizedRoomKey) { matchKey = key; break; }
        if (normalizedName && existingName && existingName === normalizedName) { matchKey = key; break; }
      }

      if (matchKey) {
        const existing = merged.get(matchKey);
        const existingIsCanonical = existing.sourceId === 'canonical';
        const incomingNotCanonical = row.sourceId !== 'canonical';
        const incomingRevision = Math.max(0, Number(row.revision || 0));
        const existingRevision = Math.max(0, Number(existing.revision || 0));
        const incomingActive = row.activity?.lastActive || 0;
        const existingActive = existing.activity?.lastActive || 0;

        if (
          (existingIsCanonical && incomingNotCanonical) ||
          incomingRevision > existingRevision ||
          (incomingRevision === existingRevision && incomingActive >= existingActive)
        ) {
          merged.delete(matchKey);
          const primaryKey = normalizedRoomId || normalizedRoomKey || normalizedId || normalizedName;
          merged.set(primaryKey, row);
        }
      } else {
        const primaryKey = normalizedRoomId || normalizedRoomKey || normalizedId || normalizedName;
        merged.set(primaryKey, row);
      }
    }
  }
  return [...merged.values()].sort((a, b) => (b.activity?.lastActive || 0) - (a.activity?.lastActive || 0));
}



// ---------------------------------------------------------------------------
// Active Cron Jobs (scheduled tasks viewer)
//
// Backed by the gateway Jobs API (GET /api/jobs — the same jobs.json surface
// `hermes cron list` reads). All reads are profile-scoped by the transport, so
// the viewer shows the active agent's own scheduled tasks. The normalizer is
// deliberately tolerant: the jobs surface has grown fields over time.
// ---------------------------------------------------------------------------

function cronScheduleParts(value) {
  if (typeof value === 'string') return { expression: value, type: '' };
  const row = asObject(value);
  return {
    expression: clean(row.expression || row.cron || row.expr || row.spec),
    everySeconds: Math.max(0, Math.floor(finiteNumber(row.every_seconds ?? row.everySeconds ?? row.interval_seconds ?? row.intervalSeconds, 0))),
    at: clean(row.at || row.run_at || row.runAt),
    type: clean(row.type || row.kind).toLowerCase(),
  };
}

function humanizeEverySeconds(seconds = 0) {
  const total = Math.max(1, Math.floor(seconds));
  if (total % 86400 === 0) return `every ${total / 86400}d`;
  if (total % 3600 === 0) return `every ${total / 3600}h`;
  if (total % 60 === 0) return `every ${total / 60}m`;
  return `every ${total}s`;
}

export function cronScheduleTag(job = {}) {
  const schedule = cronScheduleParts(job.schedule);
  if (schedule.expression) return schedule.expression;
  if (schedule.everySeconds) return humanizeEverySeconds(schedule.everySeconds);
  if (schedule.at) return `at ${schedule.at}`;
  return clean(job.schedule_human || job.scheduleHuman || job.frequency || '');
}

function cronRunRecord(value) {
  const row = asObject(value);
  return {
    status: clean(row.status || row.state || row.result).toLowerCase(),
    timestamp: timestampMs(finiteNumber(row.timestamp ?? row.ts ?? row.started_at ?? row.startedAt ?? row.finished_at ?? row.finishedAt ?? row.run_at ?? row.runAt, 0)),
    error: clean(row.error || row.error_message || row.errorMessage || row.last_fire_error || row.lastFireError),
  };
}

function cronJobStatus({ paused = false, running = false, lastRun = {}, lastFireError = '' } = {}) {
  if (running) return 'running';
  if (paused) return 'paused';
  if (lastFireError) return 'error';
  if (['failed', 'error', 'missed'].includes(lastRun.status)) return 'error';
  if (lastRun.timestamp > 0) return 'active';
  return 'active';
}

export function normalizeCronJobRows(payload = {}, { sourceId = 'gateway', now = Date.now() } = {}) {
  const rawRows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.jobs)
      ? payload.jobs
      : Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload?.data?.jobs)
          ? payload.data.jobs
          : [];
  const rows = [];
  const seen = new Set();
  for (const raw of rawRows) {
    const job = asObject(raw);
    const id = clean(job.id || job.job_id || job.jobId || job.name);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const runHistory = Array.isArray(job.runs) ? job.runs : Array.isArray(job.history) ? job.history : [];
    const lastRunRaw = job.last_run ?? job.lastRun ?? job.last_fire ?? runHistory[runHistory.length - 1];
    const lastRun = cronRunRecord(lastRunRaw);
    if (!lastRun.timestamp) {
      lastRun.timestamp = timestampMs(job.last_run_at ?? job.lastRunAt ?? job.last_fire_at ?? job.lastFireAt ?? job.last_run_time);
    }
    if (!lastRun.status) {
      lastRun.status = clean(job.last_status || job.lastStatus || (lastRun.timestamp ? 'ok' : ''));
    }
    if (!lastRun.error) lastRun.error = clean(job.last_fire_error || job.lastFireError || job.last_delivery_error || job.lastDeliveryError);
    const paused = job.paused === true || job.enabled === false || job.state === 'paused';
    const running = job.running === true || job.in_flight === true || job.state === 'running';
    rows.push({
      sourceId,
      id,
      name: clean(job.name || job.title || id).slice(0, 120),
      prompt: clean(job.prompt || job.prompt_preview || job.description || job.summary).slice(0, 240),
      scheduleTag: cronScheduleTag(job),
      status: cronJobStatus({ paused, running, lastRun }),
      paused,
      profile: clean(job.profile || job.profile_name || job.profileName),
      lastRunAt: lastRun.timestamp,
      lastRunStatus: lastRun.status,
      lastRunError: lastRun.error,
      nextRunAt: timestampMs(job.next_run_at ?? job.nextRunAt ?? job.next_fire_at ?? job.nextFireAt ?? job.next_fire_time ?? job.nextFireTime),
      fetchedAt: Math.max(0, Math.floor(finiteNumber(now, Date.now()))),
    });
  }
  return rows;
}

export function cronRelativeTime(timestamp = 0, now = Date.now()) {
  const ts = timestampMs(timestamp);
  if (!ts) return '';
  const delta = Math.max(0, Math.floor(finiteNumber(now, Date.now()))) - ts;
  const future = delta < 0;
  const minutes = Math.floor(Math.abs(delta) / 60_000);
  if (minutes < 1) return future ? 'in <1m' : 'just now';
  if (minutes < 60) return future ? `in ${minutes}m` : `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return future ? `in ${hours}h` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return future ? `in ${days}d` : `${days}d ago`;
  const months = Math.floor(days / 30);
  return future ? `in ${months}mo` : `${months}mo ago`;
}

// ---------------------------------------------------------------------------------------------------------------
// Capiz, Stage 3 (C1 s3-core1): direct chats and rooms without a mode (DESIGN-3 §5.8, §11.1), app.status
// (EXTRAS §E3.3 + DESIGN-3 §9.3), notice text (EXTRAS §E4.3, DESIGN-3 §9.4). Pure helpers: chat-core (sidepanel.js)
// feeds them its own state and does the I/O. Every name and line that leaves here is cleaned and bounded.

const TEAM_LIMITS = Object.freeze({ agents: 64, rooms: 32, members: 6, threads: 20, lastLine: 120, roomName: 64, threadTitle: 80, id: 200 });
const STATUS_LIMITS = Object.freeze({ agents: 32, running: 5, prompts: 5, rooms: 8, title: 48 });
const AGENT_STATES = Object.freeze(['idle', 'working', 'new', 'waiting', 'unavailable']);
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const RASTER_DATA_URL = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const STAGED_ID = /^[A-Za-z0-9._:-]{1,128}$/;

// Ids (chat, room, thread) are printable ASCII without spaces, as Hermes makes them; anything else is not an id.
const PRINTABLE_ID = /^[!-~]+$/;

function boundedId(value, max = TEAM_LIMITS.id) {
  const text = clean(value);
  return text && text.length <= max && PRINTABLE_ID.test(text) ? text : '';
}

/** The few ui_meta fields Capiz's picture rules read (hermes-bots look, Capiz's own recipe), copied small. */
export function studioPictureMeta(uiMeta) {
  const meta = asObject(uiMeta);
  const bots = asObject(meta['hermes-bots']);
  const out = {};
  const look = {};
  for (const key of ['title', 'imageKind', 'shape', 'color', 'pet']) {
    if (typeof bots[key] === 'string' && bots[key].length <= 256) look[key] = bots[key];
  }
  if (Object.keys(look).length) out['hermes-bots'] = look;
  const studio = meta['hermes-studio'];
  if (studio && typeof studio === 'object' && !Array.isArray(studio)) {
    let size = Infinity;
    try { size = JSON.stringify(studio).length; } catch { size = Infinity; }
    if (size <= 2048) out['hermes-studio'] = studio;
  }
  return out;
}

/** A chat's last line for tooltips and the switcher: plain text (markdown off, secrets masked), ≤ 120 characters. */
export function teamLastLine(text, max = TEAM_LIMITS.lastLine) {
  const line = previewText(String(text ?? '').slice(0, 4000), max).text;
  if (line.length <= max) return line;
  let out = '';
  for (const piece of graphemes(line)) {
    if (out.length + piece.length > max - 1) break;
    out += piece;
  }
  return `${out}…`;
}

/** The agent of a roster row, or '' (Hermes' profile id rule). */
function rosterProfile(row) {
  const name = clean(asObject(row).profileName || asObject(row).name);
  return PROFILE_ID_RE.test(name) ? name : '';
}

/**
 * getTeam().agents (DESIGN-3 §11.1): one entry per served roster row.
 *   roster            chat-core's botModeRoster rows (normalizeBotProfileList)
 *   served            the agents Hermes serves (identify), or null when unknown (then every row is available)
 *   openProfile       the agent whose direct chat is on screen ('' for none)
 *   openingProfile    the agent whose direct chat is opening
 *   workingSessionIds chat ids with a reply running (live roster + the viewed run)
 *   workingProfiles   agents with a reply running in their direct chat
 *   waitingProfiles   agents with an approval or question waiting
 *   seen              hs.studio.directChats.seen ({agent: ms})
 *   pictureFor(row)   → a resolvePicture record (or null before team/identity.mjs loads)
 *   hueFor(row, picture) → a monogram hue id or null
 */
export function buildTeamAgents({
  roster = [], served = null, openProfile = '', openingProfile = '', workingSessionIds = [], workingProfiles = [],
  waitingProfiles = [], seen = {}, pictureFor = null, hueFor = null,
} = {}) {
  const servedSet = Array.isArray(served) && served.length ? new Set(served.map(clean)) : null;
  const working = new Set((Array.isArray(workingSessionIds) ? workingSessionIds : []).map(clean).filter(Boolean));
  const workingAgents = new Set((Array.isArray(workingProfiles) ? workingProfiles : []).map(clean));
  const waiting = new Set((Array.isArray(waitingProfiles) ? waitingProfiles : []).map(clean));
  const agents = [];
  const seenIds = new Set();
  for (const row of Array.isArray(roster) ? roster : []) {
    if (agents.length >= TEAM_LIMITS.agents) break;
    if (asObject(row).type === 'group') continue;
    const profile = rosterProfile(row);
    if (!profile || seenIds.has(profile)) continue;
    seenIds.add(profile);
    const canonical = asObject(row.canonical);
    const chatId = boundedId(canonical.durableId || canonical.id);
    const lastActive = chatId ? timestampMs(canonical.lastActive) : 0;
    const title = cleanDisplayName(row.title) || cleanDisplayName(row.displayName) || profile;
    const directChat = chatId
      ? { exists: true, id: chatId, lastLine: teamLastLine(canonical.preview) }
      : { exists: false };
    const open = profile === clean(openProfile);
    const state = {
      open,
      opening: profile === clean(openingProfile),
      working: workingAgents.has(profile) || Boolean(chatId && working.has(chatId)),
      waiting: waiting.has(profile),
      available: servedSet ? servedSet.has(profile) : true,
      lastActive,
      unseen: false,
    };
    state.unseen = isUnseen({ profile, state: { open }, directChat, lastActive }, seen, { openProfile: clean(openProfile) });
    let picture = null;
    if (typeof pictureFor === 'function') {
      try { picture = pictureFor(row) || null; } catch { picture = null; }
    }
    let hue = null;
    if (typeof hueFor === 'function') {
      try { const value = hueFor(row, picture); hue = HUE_IDS.includes(value) ? value : null; } catch { hue = null; }
    }
    agents.push({
      profile,
      title,
      description: cleanDisplayName(row.description, { max: 160 }),
      picture,
      hue,
      state,
      directChat,
    });
  }
  return agents;
}

/** A room picture Capiz may draw: a raster data URL within the projection's size cap, else null. */
export function cleanRoomPicture(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && text.length <= GROUP_PROJECTION_MAX_IMAGE_CHARS && RASTER_DATA_URL.test(text) ? text : null;
}

/**
 * getTeam().rooms: the rooms chat-core lists (botModeGroupChats, placeholders already left out).
 *   activeRoomId     the room on screen; activeThreadId its open thread ('' = main)
 *   workingRoomIds   rooms with a turn running (on screen or in the background)
 *   mainTitle        the main thread's title in the caller's language
 */
// Stage 3 (C3, W3C-2): the open room's agent states for R1's room bar and Room details. Chat-core's presence words, as
// group-presence.mjs makes them; a word that is still "answering" when the room has stopped (a Stop mid-turn) is idle.
const ROOM_MEMBER_WORDS = new Set(['queued', 'working', 'typing', 'tool', 'replied', 'passed', 'failed', 'idle']);
const ROOM_MEMBER_ACTIVE = new Set(['queued', 'working', 'typing', 'tool']);
const ROOM_MEMBER_STATES_MAX = 16;

/**
 * `{ roomId, members:[{profile, state}], answering }` → `{ roomId, members:[{profile, state}] }` (≤ 16, agent ids checked,
 * unknown words dropped, duplicates once), or null. Pure; buildTeamRooms puts it on the open room only.
 */
export function teamRoomMemberStates(snapshot) {
  const value = asObject(snapshot);
  const roomId = boundedId(value.roomId);
  if (!roomId || !Array.isArray(value.members)) return null;
  const answering = value.answering === true;
  const members = [];
  const seen = new Set();
  for (const raw of value.members.slice(0, 64)) {
    if (members.length >= ROOM_MEMBER_STATES_MAX) break;
    const entry = asObject(raw);
    const profile = clean(entry.profile ?? entry.member);
    const word = clean(entry.state).toLowerCase();
    if (!PROFILE_ID_RE.test(profile) || seen.has(profile) || !ROOM_MEMBER_WORDS.has(word)) continue;
    seen.add(profile);
    members.push({ profile, state: !answering && ROOM_MEMBER_ACTIVE.has(word) ? 'idle' : word });
  }
  return { roomId, members };
}

export function buildTeamRooms({ groupChats = [], activeRoomId = '', activeThreadId = '', workingRoomIds = [], mainTitle = 'Main thread', openMembers = null } = {}) {
  const working = new Set((Array.isArray(workingRoomIds) ? workingRoomIds : []).map(clean).filter(Boolean));
  const memberStates = teamRoomMemberStates(openMembers);
  const rooms = [];
  const seenIds = new Set();
  for (const raw of Array.isArray(groupChats) ? groupChats : []) {
    if (rooms.length >= TEAM_LIMITS.rooms) break;
    const row = asObject(raw);
    const id = boundedId(row.roomId || row.id);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const members = normalizeGroupChatMembers(row.members).filter((name) => PROFILE_ID_RE.test(name)).slice(0, TEAM_LIMITS.members);
    const threads = [];
    for (const entry of groupThreadMenuEntries(row)) {
      if (threads.length >= TEAM_LIMITS.threads) break;
      const threadId = boundedId(entry.threadId, 120) || 'main';
      threads.push({
        id: threadId,
        title: threadId === 'main' ? String(mainTitle || 'Main thread') : (cleanDisplayName(entry.title, { max: TEAM_LIMITS.threadTitle }) || threadId),
        ...(threadId === (clean(activeThreadId) || 'main') && id === clean(activeRoomId) ? { current: true } : {}),
      });
    }
    const picture = cleanRoomPicture(row.image);
    rooms.push({
      id,
      name: cleanDisplayName(row.displayName || row.display_name || row.title, { max: TEAM_LIMITS.roomName }) || id,
      members,
      ...(picture ? { picture } : {}),
      state: {
        working: working.has(id) || working.has(clean(row.id)),
        open: id === clean(activeRoomId) || clean(row.id) === clean(activeRoomId),
        // W3C-2: only the open room carries its agents' states (and only when chat-core has seen a turn there).
        ...(memberStates && (id === memberStates.roomId || clean(row.id) === memberStates.roomId)
          && (id === clean(activeRoomId) || clean(row.id) === clean(activeRoomId)) ? { members: memberStates.members } : {}),
      },
      sync: row.syncState === 'local-only' ? 'local' : (row.syncState === 'sync-failed' ? 'failed' : 'saved'),
      threads,
    });
  }
  return rooms;
}

/** A stable text for change detection (hs:team-changed fires only when this changes). */
export function teamSignature(team = {}) {
  const value = asObject(team);
  try {
    return JSON.stringify({
      a: (Array.isArray(value.agents) ? value.agents : []).map((agent) => [agent.profile, agent.title, agent.description, agent.hue,
        agent.state, agent.directChat, agent.picture?.kind, agent.picture?.src ? String(agent.picture.src).length : 0, agent.picture?.hue, agent.picture?.mark]),
      r: value.rooms || [],
      n: value.agentForNewChats || '',
    });
  } catch {
    return String(Math.random());
  }
}

/**
 * One-time migration at launch (DESIGN-3 §5.8): a stored Bot Mode return profile becomes the agent for new chats again
 * and is cleared. → `{ changed, profile, settings }` (a new object; the input is untouched).
 */
export function migrateBotModeReturnProfile(settings = {}) {
  const current = asObject(settings);
  const profile = clean(current.botModeReturnProfile);
  if (!profile) return { changed: false, profile: '', settings: current };
  return {
    changed: true,
    profile,
    settings: { ...current, activeProfile: profile, botModeReturnProfile: '', botModeSelectedProfile: '' },
  };
}

function statusTitle(value) {
  return previewText(String(value ?? '').slice(0, 2000), STATUS_LIMITS.title).text;
}

function statusCount(value) {
  const number = Math.floor(finiteNumber(value, 0));
  return Math.max(0, Math.min(9999, number));
}

/**
 * The app.status push (EXTRAS §E3.3 + DESIGN-3 §9.3), built from chat-core's state. Native validates it again; this
 * keeps the page side bounded and clean too (names as profile ids, titles cleaned and masked to 48, lists capped).
 */
export function buildAppStatus(input = {}) {
  const value = asObject(input);
  const gateway = ['running', 'degraded', 'starting', 'stopped', 'unknown'].includes(value.gateway) ? value.gateway : 'unknown';
  const agents = [];
  for (const agent of Array.isArray(value.agents) ? value.agents : []) {
    if (agents.length >= STATUS_LIMITS.agents) break;
    const name = clean(asObject(agent).name || asObject(agent).profile);
    if (!PROFILE_ID_RE.test(name)) continue;
    const entry = { name, label: statusTitle(agent.label || agent.title || name) || name };
    if (HUE_IDS.includes(agent.hue)) entry.hue = agent.hue;
    entry.state = AGENT_STATES.includes(agent.state) ? agent.state : 'idle';
    agents.push(entry);
  }
  const chats = (list, max, withKind) => {
    const out = [];
    for (const item of Array.isArray(list) ? list : []) {
      if (out.length >= max) break;
      const sessionId = boundedId(asObject(item).sessionId);
      if (!sessionId) continue;
      const chat = { sessionId, title: statusTitle(item.title) };
      const agent = clean(item.agent);
      if (PROFILE_ID_RE.test(agent)) chat.agent = agent;
      if (withKind) chat.kind = item.kind === 'clarify' ? 'clarify' : 'approval';
      out.push(chat);
    }
    return out;
  };
  const rooms = [];
  for (const room of Array.isArray(value.rooms) ? value.rooms : []) {
    if (rooms.length >= STATUS_LIMITS.rooms) break;
    const id = boundedId(asObject(room).id);
    if (!id) continue;
    rooms.push({ id, name: statusTitle(room.name) || id, answering: room.answering === true });
  }
  const look = asObject(value.appearance);
  const appearance = { mode: look.mode === 'light' ? 'light' : 'dark' };
  for (const key of ['accent', 'background', 'signalB']) {
    if (typeof look[key] === 'string' && HEX_COLOR.test(look[key])) appearance[key] = look[key].toLowerCase();
  }
  const chat = asObject(value.chat);
  const currentAgent = clean(value.currentAgent);
  const zoom = finiteNumber(value.textZoom, 1);
  const running = chats(value.running, STATUS_LIMITS.running, false);
  const prompts = chats(value.prompts, STATUS_LIMITS.prompts, true);
  return {
    gateway,
    agents,
    ...(PROFILE_ID_RE.test(currentAgent) ? { currentAgent } : {}),
    running,
    runningCount: statusCount(value.runningCount ?? running.length),
    routinesRunning: statusCount(value.routinesRunning),
    prompts,
    promptCount: statusCount(value.promptCount ?? prompts.length),
    inbox: statusCount(value.inbox),
    readOnly: value.readOnly === true,
    textZoom: Math.min(1.6, Math.max(0.8, zoom)),
    appearance,
    rooms,
    chat: {
      running: chat.running === true,
      inRoom: chat.inRoom === true,
      canAttach: chat.canAttach === true,
      canCapture: chat.canCapture === true,
      hasAgent: chat.hasAgent === true,
    },
  };
}

/**
 * Runs `fn` at most once per `minIntervalMs`: the first request runs at once, later ones inside the window collapse
 * into one trailing run. → `{ request(), flush(), cancel(), pending() }`.
 */
export function createCoalescer(fn, { minIntervalMs = 500, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let last = Number.NEGATIVE_INFINITY;
  let timer = null;
  const run = () => {
    timer = null;
    last = now();
    try { fn(); } catch { /* a failing run never stops the next one */ }
  };
  return {
    request() {
      if (timer !== null) return;
      const wait = last + minIntervalMs - now();
      if (wait <= 0) run();
      else timer = setTimer(run, wait);
    },
    flush() {
      if (timer === null) return;
      clearTimer(timer);
      run();
    },
    cancel() {
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
    pending: () => timer !== null,
  };
}

/**
 * "Hermes stopped" / "Hermes is back" (EXTRAS §E4.2 `system`): stopped only after 30 s down while something ran, back
 * only after a stopped notice, each at most once per 10 minutes. `update({connected, running})` → 'stopped' | 'back' | null;
 * `dueIn()` → ms until a pending stopped check, or -1.
 */
export function createGatewayNoticeTracker({ now = () => Date.now(), downAfterMs = 30_000, minGapMs = 600_000 } = {}) {
  let downSince = 0;
  let ranWhileDown = false;
  let announced = false;
  let lastStopped = Number.NEGATIVE_INFINITY;
  let lastBack = Number.NEGATIVE_INFINITY;
  return {
    update({ connected = true, running = false } = {}) {
      const at = now();
      if (connected) {
        const wasAnnounced = announced;
        downSince = 0;
        ranWhileDown = false;
        announced = false;
        if (wasAnnounced && at - lastBack >= minGapMs) {
          lastBack = at;
          return 'back';
        }
        return null;
      }
      if (!downSince) downSince = at;
      if (running) ranWhileDown = true;
      if (!announced && ranWhileDown && at - downSince >= downAfterMs && at - lastStopped >= minGapMs) {
        announced = true;
        lastStopped = at;
        return 'stopped';
      }
      return null;
    },
    dueIn() {
      if (!downSince || announced || !ranWhileDown) return -1;
      return Math.max(0, downSince + downAfterMs - now());
    },
  };
}

/**
 * The native `notify` payload for a finished reply (kind `reply`): "{Name} replied" with the chat title as subtitle, or
 * "{Room}: {Name} replied" in a room. The body is the cleaned, masked preview (EXTRAS §E4.3).
 */
export function studioReplyNotice({ agent = '', room = '', chatTitle = '', text = '', sessionId = '', profile = '' } = {}) {
  const who = room ? `${notifyName(room)}: ${notifyName(agent) || 'Hermes'}` : agent;
  const shown = buildNotification('reply', { agent: who, chatTitle: room ? '' : chatTitle, text });
  const id = boundedId(sessionId);
  const owner = clean(profile);
  return {
    title: shown.title,
    ...(shown.subtitle ? { subtitle: shown.subtitle } : {}),
    body: shown.body,
    kind: 'reply',
    id: `run-${id}`.slice(0, 200),
    sessionId: id,
    ...(PROFILE_ID_RE.test(owner) ? { profile: owner } : {}),
  };
}

/**
 * Title and body of an approval or question notice (EXTRAS §E4.3 rule 5): an approval names only the program it runs
 * (never its arguments), a question its cleaned text. The caller sends them with kind 'approval' (native's strict
 * form) or 'clarify'.
 */
export function studioPromptNoticeText(entry = {}, { agent = '' } = {}) {
  const value = asObject(entry);
  if (value.kind === 'clarify') {
    const questions = Array.isArray(value.questions) ? value.questions : [];
    const shown = buildNotification('clarify', { agent, question: String(asObject(questions[0]).question || value.question || '') });
    return { title: shown.title, body: shown.body };
  }
  const shown = buildNotification('approval', { agent, command: typeof value.command === 'string' ? value.command : '' });
  return { title: shown.title, body: shown.body };
}

/**
 * The window title and subtitle (DESIGN-3 §5.7): a direct chat → name + "Direct chat" ("Opening…" while it opens);
 * a room → room + "{n} agents"; a room thread → room + thread title; a regular chat → its title, no subtitle.
 * `words` = { direct, opening, roomAgents(n), fallback }.
 */
export function studioWindowTitle(state = {}, words = {}) {
  const value = asObject(state);
  const say = asObject(words);
  const name = (text, max = 120) => cleanDisplayName(text, { max });
  const fallback = name(say.fallback) || 'Capiz';
  if (value.kind === 'direct') {
    return { title: name(value.name) || fallback, subtitle: name(value.opening ? say.opening : say.direct, 80) };
  }
  if (value.kind === 'room') {
    const thread = name(value.thread, 80);
    const count = Math.max(0, Math.floor(finiteNumber(value.members, 0)));
    const roomAgents = typeof say.roomAgents === 'function' ? say.roomAgents(count) : `${count} agents`;
    return { title: name(value.name) || fallback, subtitle: thread || name(roomAgents, 80) };
  }
  return { title: name(value.title) || fallback, subtitle: '' };
}

/**
 * Staged items handed to newChat({attachments}) (EXTRAS §E7 StagedItem): at most 10, each with an attachment-store id,
 * a plain name and a mime type. Anything else is dropped.
 */
export function cleanStagedItems(items) {
  const out = [];
  for (const raw of Array.isArray(items) ? items : []) {
    if (out.length >= 10) break;
    const item = asObject(raw);
    const id = clean(item.id);
    if (!STAGED_ID.test(id)) continue;
    const name = cleanDisplayName(item.name, { max: 255 }).replace(/[\\/]/g, '_') || 'file';
    const mime = /^[a-z]+\/[A-Za-z0-9.+-]{1,80}$/.test(clean(item.mime)) ? clean(item.mime) : 'application/octet-stream';
    out.push({ id, name, mime, kind: item.kind === 'image' ? 'image' : 'file' });
  }
  return out;
}

/** "Hermes stopped" / "Hermes is back" as a native `notify` payload (kind `system`; a click shows the chat). */
export function studioSystemNotice(state = 'stopped') {
  const which = state === 'back' ? 'back' : 'stopped';
  const shown = buildNotification('system', { state: which });
  return { title: shown.title, body: shown.body, kind: 'system', id: `system-${which}`, page: 'chat' };
}
