// Capiz, Stage 3 (C1 s3-core1): chat-core's own Capiz copy (direct chat start state, toasts, window subtitles,
// Settings › Agents & rooms). English only; the integration unit merges these keys into lib/locales/en.mjs
// (DESIGN-3 §13). Until then `tStudio(key, vars, t)` asks the catalog first and falls back to this table.
//
// Pure module: no DOM, no storage, no globals at import time (loads in node for the tests).
// Values are plain text. Callers put the result into the page with textContent only; `{name}`-style placeholders are
// filled with plain strings (no markup is ever built from them).

export const STUDIO_CORE_STRINGS = Object.freeze({
  // Window subtitles (window.setTitle {title, subtitle}; DESIGN-3 §5.7, §5.8)
  'studio.core.subtitleDirect': 'Direct chat',
  'studio.core.subtitleOpening': 'Opening…',
  'studio.core.subtitleRoom': '{count} agents',
  // Direct chat start state (DESIGN-3 §5.7)
  'studio.core.startCallout': 'Your ongoing chat with {name}. Your other Hermes apps show it too.',
  'studio.core.startCustomise': 'Customise {name}…',
  'studio.core.startNewChat': 'New chat with {name}',
  'studio.core.startRegion': 'Start of your direct chat with {name}',
  // Opening and leaving (DESIGN-3 §5.8, §5.10)
  'studio.core.firstOpenTitle': '{name}’s direct chat',
  'studio.core.firstOpenDetail': 'Hermes keeps one direct chat for each agent. Your other Hermes apps show it too.',
  'studio.core.openFailed': 'Couldn’t open {name}’s direct chat',
  'studio.core.openFailedDetail': 'Hermes didn’t open the chat. Try again in a moment.',
  'studio.core.tryAgain': 'Try again',
  'studio.core.notServed': '{name} isn’t served by Hermes any more.',
  'studio.core.needsClick': 'Click {name} to start the direct chat',
  'studio.core.needsClickDetail': 'Capiz starts an agent’s direct chat in Hermes only when you choose the agent yourself.',
  'studio.core.needsClickAction': 'Start the chat',
  'studio.core.readOnlyDirect': 'Read-only test: Capiz would start {name}’s direct chat.',
  'studio.core.readOnlyDirectDetail': 'Starting a direct chat writes to Hermes, so it is turned off during this test.',
  'studio.core.keepsWorking': '{room} keeps working in the background.',
  'studio.core.roomUnavailable': 'That room isn’t available',
  'studio.core.roomUnavailableDetail': 'Hermes doesn’t list this room right now.',
  'studio.core.readOnlyChanges': 'Read-only test: changes are turned off.',
  'studio.core.finishReplyFirst': 'Finish the current reply first',
  // Settings › Agents & rooms (DESIGN-3 §5.10, §6.10)
  'studio.core.settingsTitle': 'Agents & rooms',
  'studio.core.settingsSummary': 'Direct chats, rooms and each agent’s routines.',
  'studio.core.settingsCopy': 'Direct chats with each agent, and rooms where several agents answer together.',
  'studio.core.showDirectChats': 'Show direct chats in the sidebar',
  'studio.core.showDirectChatsHelp': 'One click to each agent’s ongoing chat. Rooms appear with your chats. Hermes calls these Bot Mode chats.',
  'studio.core.directChatsWhen': 'Direct chats appear when Hermes serves two or more agents.',
  'studio.core.statusOn': 'Direct chats are on.',
  'studio.core.statusOff': 'Direct chats are off.',
  'studio.core.order': 'Order',
  'studio.core.orderRecent': 'Most recent first',
  'studio.core.orderMine': 'My order',
  'studio.core.routinesTitle': 'Routines for this agent',
  'studio.core.routinesCopy': 'Scheduled routines that run on this agent.',
  'studio.core.routinesRefresh': 'Refresh routines',
  // Names used when Hermes gives none
  'studio.core.agentFallback': 'Agent',
  'studio.core.roomFallback': 'Room',
  'studio.core.mainThread': 'Main thread',
  // Stage 3 (C2 s3-core2): the composer's behaviour (DESIGN-3 §7.3-§7.6, §7.13), drops (§9.5, EXTRAS §E5.2), capture
  // (§9.6, EXTRAS §E6) and quick ask (EXTRAS §E2.4). The view's own copy is in native/composer-strings.mjs (K1).
  'studio.core.capsuleTipNotConnected': 'Hermes isn’t answering. Your message stays here.',
  'studio.core.capsuleTipReadOnly': 'Read-only test: chats can’t be sent',
  'studio.core.capsuleTipAgentGone': '{name} isn’t served by Hermes any more.',
  'studio.core.roomQueuedTitle': 'Message queued',
  'studio.core.roomQueuedDetail': 'It goes to the room when this reply ends.',
  'studio.core.modelEffort': 'Effort',
  'studio.core.modelEffortLow': 'Low',
  'studio.core.modelEffortMedium': 'Medium',
  'studio.core.modelEffortHigh': 'High',
  'studio.core.modelMoreModels': 'More models…',
  'studio.core.paletteSectionRun': 'Run',
  'studio.core.paletteSectionChat': 'Chat',
  'studio.core.paletteSectionAgent': 'Agent',
  'studio.core.paletteSectionSkills': '{name}’s skills',
  'studio.core.paletteSectionStudio': 'Capiz',
  'studio.core.paletteAgentFallback': 'Agent',
  'studio.core.paletteCmdSteer': 'Guide the reply while it runs',
  'studio.core.paletteCmdQueue': 'Send after this reply',
  'studio.core.paletteCmdBtw': 'Ask a side question about this chat',
  'studio.core.paletteCmdStop': 'Stop the reply',
  'studio.core.paletteCmdNew': 'Start a new chat',
  'studio.core.paletteCmdRetry': 'Send your last message again',
  'studio.core.paletteCmdReset': 'Start over in a clean chat',
  'studio.core.paletteCmdCompact': 'Make room in the context',
  'studio.core.paletteCmdBg': 'Run a task in the background, starting fresh',
  'studio.core.paletteCmdModel': 'Choose a model',
  'studio.core.paletteCmdSkills': 'Show {name}’s skills',
  'studio.core.paletteCmdHelp': 'List the commands',
  'studio.core.paletteCmdPage': 'Open {page}',
  'studio.core.dropComposer': 'Drop to add to your message',
  'studio.core.dropAgentDirect': 'Send to {name}',
  'studio.core.dropAgentNew': 'Drop to start a chat with {name}',
  'studio.core.dropChat': 'Drop to add to “{title}”',
  'studio.core.dropRoom': 'Rooms take text only for now.',
  'studio.core.dropCode': 'Drop to add to your request',
  'studio.core.dropLocalChat': 'Add to this chat',
  'studio.core.dropPicture': 'Drop a picture',
  'studio.core.dropPictureOnly': 'Drop a PNG, JPEG, HEIC or WebP picture.',
  'studio.core.dropAgentGone': '{name} isn’t available right now.',
  'studio.core.dropChatChanged': 'Another chat opened before the files were ready, so they weren’t added. Drop them again.',
  'studio.core.dropRefusedOne': '1 item not added',
  'studio.core.dropRefusedMany': '{count} items not added',
  'studio.core.dropRefusedMore': '+{count} more',
  'studio.core.dropReasonLink': '“{name}” is a link to another file. Drag the original file instead.',
  'studio.core.dropReasonPackage': '“{name}” is an app or package. Capiz doesn’t attach apps.',
  'studio.core.dropReasonProgram': '“{name}” is a program, not a document, so it wasn’t attached.',
  'studio.core.dropReasonSecret': '“{name}” usually holds keys or passwords, so Capiz doesn’t attach it.',
  'studio.core.dropReasonIcloud': '“{name}” is still in iCloud. Download it in Finder first.',
  'studio.core.dropReasonTooLarge': '“{name}” is larger than Capiz attaches.',
  'studio.core.dropReasonCount': '“{name}” wasn’t added: a message takes at most 10 items.',
  'studio.core.dropReasonType': 'Capiz can’t attach this kind of file (“{name}”).',
  'studio.core.dropReasonUnreadable': 'Capiz couldn’t read “{name}”.',
  'studio.core.dropReasonFolder': '“{name}” is a folder.',
  'studio.core.dropReasonRoom': 'Rooms take text only for now.',
  'studio.core.dropReasonUnavailable': '“{name}” couldn’t be added.',
  'studio.core.folderRefused': '“{name}” is a folder',
  'studio.core.folderListAction': 'Attach a list of the files',
  'studio.core.roomsTextOnly': 'Rooms take text only for now.',
  'studio.core.linkRefused': 'That isn’t a web address Capiz can add.',
  'studio.core.captureUnavailable': 'Screen capture isn’t available.',
  'studio.core.captureDenied': 'macOS needs your OK before Capiz can capture the screen.',
  'studio.core.captureBusy': 'A screen capture is already open.',
  'studio.core.captureNotActive': 'Click in Capiz first, then capture the screen.',
  'studio.core.captureTooMany': 'A message takes at most 4 screen captures.',
  'studio.core.captureFailed': 'Capiz couldn’t capture the screen.',
  'studio.core.quickAskOpenLater': 'Opening your quick ask chat when this reply finishes',
});

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]{0,31})\}/g;

/** Fills `{name}` placeholders with plain strings (missing values become ''). Never builds markup. */
export function formatStudio(template, vars = {}) {
  const values = vars && typeof vars === 'object' ? vars : {};
  return String(template ?? '').replace(PLACEHOLDER, (whole, name) => (
    Object.prototype.hasOwnProperty.call(values, name) && values[name] != null ? String(values[name]) : ''
  ));
}

/**
 * Capiz copy for `key`: the locale catalog's text when it has the key (`translate(key, vars)` answers something other
 * than the key itself), else this table's English, else the key. Placeholders are filled either way.
 */
export function tStudio(key, vars = {}, translate = null) {
  const id = String(key || '');
  let template = '';
  if (typeof translate === 'function') {
    try {
      const value = translate(id, vars);
      if (typeof value === 'string' && value && value !== id) template = value;
    } catch {
      template = '';
    }
  }
  if (!template) template = Object.prototype.hasOwnProperty.call(STUDIO_CORE_STRINGS, id) ? STUDIO_CORE_STRINGS[id] : id;
  return formatStudio(template, vars);
}

export default STUDIO_CORE_STRINGS;
