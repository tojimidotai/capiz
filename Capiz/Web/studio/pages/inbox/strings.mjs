// Capiz › Inbox: English defaults for 'studio.inbox.<name>' (BUILD-PLAN §4.6). Capiz's own copy; the
// integrator merges it into lib/locales/en.mjs. Plurals are {one, other}; placeholders are {name}.

export default {
  // Page
  title: 'Inbox',
  subtitleBase: 'Results from your routines',
  loadingSubtitle: 'Loading results…',
  subtitleUnsupported: 'Not available in this version of Hermes',
  countUnread: { one: '{count} unread', other: '{count} unread' },
  allRead: 'All read',
  tabAll: 'All',
  tabUnread: 'Unread',
  searchPlaceholder: 'Search inbox',
  listLabel: 'Routine results',
  openRoutines: 'Open Routines',
  refreshList: 'Refresh',
  badgeLabel: { one: '{count} unread', other: '{count} unread' },

  // Rows
  running: 'Running…',
  runningBadge: 'Running',
  unreadBadge: 'Unread',
  noPreview: 'No text in this result',
  yesterday: 'Yesterday',
  rowLabel: '{name}, {agent}, {time}',
  rowLabelUnread: 'Unread: {name}, {agent}, {time}',
  rowLabelRunning: 'Running: {name}, {agent}',

  // Empty, no match, unsupported, errors
  emptyTitle: 'No results yet',
  emptyMessage: 'When a routine sends results to your Inbox, they appear here.',
  emptyAgentTitle: 'No results for {agent} yet',
  caughtUpTitle: 'You’re all caught up',
  caughtUpMessage: 'Nothing unread. Earlier results are under All.',
  showAll: 'Show all',
  noMatchTitle: 'No results match “{query}”',
  noMatchMessage: 'Try another word, or clear the search.',
  clearSearch: 'Clear search',
  unsupportedTitle: 'This needs a newer Hermes',
  unsupportedMessage: 'The Hermes on this Mac doesn’t keep an Inbox for routine results. Routines can still send their results to a chat app or keep them on this Mac.',
  agentFailed: 'Couldn’t load {agent}’s results.',

  // Reader
  pickTitle: 'Pick a result to read it',
  pickMessageUnread: { one: '{count} result is waiting.', other: '{count} results are waiting.' },
  pickMessageRunning: { one: '{count} routine is still running.', other: '{count} routines are still running.' },
  pickMessageRead: 'Results from your routines show here, one at a time.',
  backToList: 'Inbox',
  readerMeta: '{agent} · {time}',
  readerMetaOneAgent: '{time}',
  openAsChat: 'Open as chat',
  newChatAbout: 'New chat about this',
  markUnread: 'Mark as unread',
  markRead: 'Mark as read',
  openRoutine: 'Open routine',
  readOnlyCallout: 'Routine results are read-only. Start a new chat to follow up.',
  readOnlyNoMark: 'Read-only test: opening a result doesn’t mark it read.',
  loadingReply: 'Loading the result…',
  runningTitle: 'Still running',
  runningMessage: 'This routine is still working. Its result appears here when it’s done.',
  noReplyTitle: 'No written result',
  noReplyMessage: 'This run finished without a written reply. Open it as a chat to see everything it did.',
  goneTitle: 'This result is gone',
  goneMessage: 'Its chat was deleted or archived in Hermes.',
  previewOnly: 'Showing the short preview Hermes saved with this result.',

  // Actions and toasts
  markFailed: 'Couldn’t mark “{name}” as read',
  markUnreadFailed: 'Couldn’t mark “{name}” as unread',
  routineGone: 'This routine no longer exists',
  routineGoneDetail: '“{name}” was deleted. Its results stay in your Inbox.',
  draftIntro: 'About the “{name}” result from {time}:',

  // New results (native notification and in-app toast)
  notifyOne: 'New result from {name}',
  notifyMany: { one: '{count} new routine result', other: '{count} new routine results' },
  notifyNames: '{names}',
  notifyNamesMore: { one: '{names} and {count} more', other: '{names} and {count} more' },
  notifyRunningDone: 'Finished just now.',
  show: 'Show',
};
