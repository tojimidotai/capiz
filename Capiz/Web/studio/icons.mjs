// Capiz: line icons for the sidebar and the management pages (DESIGN §5.7). Own artwork only:
// 16×16 viewBox, stroke = currentColor, 1.5 stroke, round caps and joins, no fills except small dots. Same style as
// the three glyphs in native/layout.mjs (compose, agents, settings), which are repeated here so pages can use them.
// Pages add page-local glyphs with registerIcons({'<page>:<name>': '<path …/>'}) (markup they ship themselves).

const dot = (cx, cy, r = 0.95) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" stroke="none"/>`;

const GLYPHS = {
  // Navigation
  chats: '<path d="M3.25 3.25h9.5a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.25v-2.25h-.75a1.5 1.5 0 0 1-1.5-1.5v-5.5a1.5 1.5 0 0 1 1.5-1.5z"/><path d="M5.25 6.5h5.5M5.25 8.75h3.25"/>',
  inbox: '<path d="M2.25 9.25v3a1.5 1.5 0 0 0 1.5 1.5h8.5a1.5 1.5 0 0 0 1.5-1.5v-3"/><path d="M2.25 9.25h3l1 1.5h3.5l1-1.5h3"/><path d="M8 2.25v5.25M5.75 5.25 8 7.5l2.25-2.25"/>',
  code: '<path d="M5 4.25 1.5 8 5 11.75M11 4.25 14.5 8 11 11.75M9.35 2.75l-2.7 10.5"/>',
  'local-chat': '<path d="M8 2.5c3.3 0 5.75 2.1 5.75 4.9s-2.45 4.9-5.75 4.9c-.62 0-1.21-.07-1.77-.21L3.4 13.6l.5-2.75C2.87 9.98 2.25 8.78 2.25 7.4 2.25 4.6 4.7 2.5 8 2.5z"/>' + dot(5.4, 7.4, 0.8) + dot(8, 7.4, 0.8) + dot(10.6, 7.4, 0.8),
  market: '<path d="M4 6.25h7l1 7.5H3z"/><path d="M5.75 6.25V5a1.75 1.75 0 0 1 3.5 0v1.25"/><path d="M12.75 1.25v2.75M11.375 2.625h2.75"/>',
  connections: '<path d="M6 1.75v2.75M10 1.75v2.75"/><path d="M4.25 4.5h7.5v2.75a3.75 3.75 0 0 1-7.5 0z"/><path d="M8 11v.75a2.5 2.5 0 0 0 2.5 2.5h2.25"/>',
  skills: '<path d="M8 5.75c-1.4-.95-3.3-1.2-5.75-.95v8c2.45-.25 4.35 0 5.75.95 1.4-.95 3.3-1.2 5.75-.95v-8c-2.45-.25-4.35 0-5.75.95z"/><path d="M8 5.75v8"/><path d="M8 .9v2.6M6.7 2.2h2.6"/>',
  memory: '<path d="M6.25 2.25h6a1.5 1.5 0 0 1 1.5 1.5V10"/><path d="M4.25 4h6.25a1.5 1.5 0 0 1 1.5 1.5v6.25"/><path d="M2.25 7.25a1.5 1.5 0 0 1 1.5-1.5h4.5l2.25 2.25v4.25a1.5 1.5 0 0 1-1.5 1.5h-5.25a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M8.25 5.75V8h2.25"/>',
  routines: '<path d="M12.98 5.13A5.75 5.75 0 1 1 8 2.25"/><path d="m6.6 .95 1.4 1.3-1.4 1.3"/><path d="M8 5.25V8l1.9 1.2"/>',
  kanban: '<rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2"/><path d="M5.25 2.25v7.5M8 2.25v4.5M10.75 2.25v9"/>',
  agents: '<circle cx="6" cy="5.4" r="2.3"/><path d="M1.9 13.1c.45-2.3 2.05-3.55 4.1-3.55s3.65 1.25 4.1 3.55"/><path d="M10.6 3.45a2 2 0 0 1 0 3.9"/><path d="M11.7 9.75c1.3.35 2.15 1.35 2.4 2.95"/>',
  tools: '<path d="M9.75 2.4a3.25 3.25 0 0 0-3.95 4.35L2.6 9.95a1.35 1.35 0 0 0 1.9 1.9l3.2-3.2A3.25 3.25 0 0 0 12.05 4.7l-1.9 1.9-1.75-.35-.35-1.75z"/>',
  library: '<rect x="2.25" y="2.25" width="5" height="5" rx="1.25"/><rect x="8.75" y="2.25" width="5" height="5" rx="1.25"/><rect x="2.25" y="8.75" width="5" height="5" rx="1.25"/><rect x="8.75" y="8.75" width="5" height="5" rx="1.25"/><path d="m9.85 6 1.35-1.55.9.9.6-.6.9.95"/>',
  system: '<path d="M4.11 12.64A5.5 5.5 0 1 1 11.89 12.64"/><path d="m8 8.75 2.4-2.4"/>' + dot(8, 8.75, 1),
  'local-models': '<rect x="4" y="4" width="8" height="8" rx="1.5"/><rect x="6.25" y="6.25" width="3.5" height="3.5" rx=".75"/><path d="M6 1.75V4M8 1.75V4M10 1.75V4M6 12v2.25M8 12v2.25M10 12v2.25M1.75 6H4M1.75 8H4M1.75 10H4M12 6h2.25M12 8h2.25M12 10h2.25"/>',
  more: dot(3.5, 8, 1.1) + dot(8, 8, 1.1) + dot(12.5, 8, 1.1),
  compose: '<path d="M8.25 2.75H4.25a1.5 1.5 0 0 0-1.5 1.5v7.5a1.5 1.5 0 0 0 1.5 1.5h7.5a1.5 1.5 0 0 0 1.5-1.5v-4"/><path d="M11.9 2.1a1.27 1.27 0 0 1 1.8 1.8L8.3 9.3l-2.35.65.65-2.35z"/>',
  phone: '<rect x="4.25" y="1.75" width="7.5" height="12.5" rx="1.75"/><path d="M7 11.75h2"/>',
  settings: '<path d="M2.25 4.75h6.5M12.25 4.75h1.5M2.25 11.25h1.5M7.25 11.25h6.5"/><circle cx="10.5" cy="4.75" r="1.75"/><circle cx="5.5" cy="11.25" r="1.75"/>',
  // Actions
  plus: '<path d="M8 3v10M3 8h10"/>',
  minus: '<path d="M3 8h10"/>',
  search: '<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3.5 3.5"/>',
  filter: '<path d="M2.5 4.25h11M4.5 8h7M6.5 11.75h3"/>',
  sort: '<path d="M5 3v10M2.75 5.25 5 3l2.25 2.25M11 13V3M8.75 10.75 11 13l2.25-2.25"/>',
  refresh: '<path d="M13.25 8a5.25 5.25 0 1 1-1.54-3.71"/><path d="M13.25 2.25V5H10.5"/>',
  restart: '<path d="M2.75 8a5.25 5.25 0 1 0 1.54-3.71"/><path d="M2.75 2.25V5H5.5"/><path d="M8 5.5v3"/>',
  'chevron-right': '<path d="m6 3.5 4.5 4.5L6 12.5"/>',
  'chevron-left': '<path d="M10 3.5 5.5 8l4.5 4.5"/>',
  'chevron-down': '<path d="m3.5 6 4.5 4.5L12.5 6"/>',
  'chevron-up': '<path d="m3.5 10 4.5-4.5 4.5 4.5"/>',
  'chevron-updown': '<path d="m5 6 3-3 3 3M5 10l3 3 3-3"/>',
  back: '<path d="M10 3.5 5.5 8l4.5 4.5"/>',
  close: '<path d="m4 4 8 8M12 4l-8 8"/>',
  external: '<path d="M9.25 2.75h4v4M13.25 2.75 7.5 8.5"/><path d="M11.75 9.25v3a1.5 1.5 0 0 1-1.5 1.5h-6a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5h3"/>',
  reveal: '<path d="M2.25 4.25a1.5 1.5 0 0 1 1.5-1.5h2.5l1.5 1.75h4.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M6.25 9.25h4.25M9 7.5l1.75 1.75L9 11"/>',
  lock: '<rect x="3.25" y="7" width="9.5" height="6.75" rx="1.5"/><path d="M5.25 7V5.25a2.75 2.75 0 0 1 5.5 0V7"/>',
  unlock: '<rect x="3.25" y="7" width="9.5" height="6.75" rx="1.5"/><path d="M5.25 7V5.25a2.75 2.75 0 0 1 5.35-.9"/>',
  trash: '<path d="M2.75 4.25h10.5M6.25 4.25V2.75h3.5v1.5"/><path d="m4.25 4.25.6 8.6a1.25 1.25 0 0 0 1.25 1.15h3.8a1.25 1.25 0 0 0 1.25-1.15l.6-8.6"/><path d="M6.75 7v4.25M9.25 7v4.25"/>',
  edit: '<path d="M11.1 2.4a1.48 1.48 0 0 1 2.1 2.1l-7.6 7.6-2.85.75.75-2.85z"/><path d="m9.8 3.7 2.1 2.1"/>',
  copy: '<rect x="5.25" y="5.25" width="8.5" height="8.5" rx="1.5"/><path d="M10.75 5.25v-1.5a1.5 1.5 0 0 0-1.5-1.5h-5.5a1.5 1.5 0 0 0-1.5 1.5v5.5a1.5 1.5 0 0 0 1.5 1.5h1.5"/>',
  download: '<path d="M8 2.25v8M4.75 7 8 10.25 11.25 7M2.75 13.25h10.5"/>',
  upload: '<path d="M8 10.25v-8M4.75 5.5 8 2.25l3.25 3.25M2.75 13.25h10.5"/>',
  link: '<path d="M6.9 9.1a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-.8.8"/><path d="M9.1 6.9a2.6 2.6 0 0 0-3.7 0L3.3 9a2.6 2.6 0 0 0 3.7 3.7l.8-.8"/>',
  play: '<path d="M5 3.25v9.5L12.75 8z"/>',
  pause: '<path d="M5.5 3.5v9M10.5 3.5v9"/>',
  stop: '<rect x="3.75" y="3.75" width="8.5" height="8.5" rx="1.5"/>',
  archive: '<rect x="2" y="2.75" width="12" height="3" rx="1"/><path d="M3 5.75v6.5a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5v-6.5"/><path d="M8 7.75v3.75M6.25 9.75 8 11.5l1.75-1.75"/>',
  eye: '<path d="M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8z"/><circle cx="8" cy="8" r="2"/>',
  // Status
  check: '<path d="m3.25 8.25 3 3 6.5-6.5"/>',
  warning: '<path d="M7.13 2.9a1 1 0 0 1 1.74 0l5.2 9.1a1 1 0 0 1-.87 1.5H2.8a1 1 0 0 1-.87-1.5z"/><path d="M8 6.5v3"/>' + dot(8, 11.4, 0.85),
  info: '<circle cx="8" cy="8" r="5.75"/><path d="M8 7.25v4"/>' + dot(8, 5.1, 0.85),
  error: '<circle cx="8" cy="8" r="5.75"/><path d="m5.9 5.9 4.2 4.2M10.1 5.9l-4.2 4.2"/>',
  'slash-circle': '<circle cx="8" cy="8" r="5.75"/><path d="m3.95 12.05 8.1-8.1"/>',
  clock: '<circle cx="8" cy="8" r="5.75"/><path d="M8 4.75V8l2.25 1.5"/>',
  bolt: '<path d="M9 1.75 3.75 9h4l-1 5.25L12.25 7h-4z"/>',
  spark: '<path d="M8 2.5c.5 3 2 4.5 5.5 5.5-3.5 1-5 2.5-5.5 5.5-.5-3-2-4.5-5.5-5.5 3.5-1 5-2.5 5.5-5.5z"/>',
  star: '<path d="m8 2.25 1.75 3.6 3.95.55-2.85 2.75.7 3.9L8 11.2l-3.55 1.85.7-3.9L2.3 6.4l3.95-.55z"/>',
  seal: '<path d="m8 1.75 1.55 1.15 1.95-.1.6 1.85 1.55 1.15-.6 1.85.6 1.85-1.55 1.15-.6 1.85-1.95-.1L8 14.25l-1.55-1.15-1.95.1-.6-1.85-1.55-1.15.6-1.85-.6-1.85 1.55-1.15.6-1.85 1.95.1z"/><path d="m5.75 8 1.5 1.5 3-3"/>',
  shield: '<path d="M8 1.75 13 3.5v4.25c0 3.1-2.1 5.4-5 6.5-2.9-1.1-5-3.4-5-6.5V3.5z"/>',
  // Objects
  image: '<rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.5"/><circle cx="5.75" cy="6.25" r="1.1"/><path d="m2.75 12 3.5-3.5 2.25 2.25 1.75-1.75 3.25 3"/>',
  file: '<path d="M4.25 1.75h5l3 3v8.25a1.25 1.25 0 0 1-1.25 1.25h-6.75A1.25 1.25 0 0 1 3 13V3a1.25 1.25 0 0 1 1.25-1.25z"/><path d="M9 1.75V5h3.25"/>',
  key: '<circle cx="5.25" cy="10.75" r="2.75"/><path d="m7.25 8.75 5.5-5.5M10.75 5.25l1.75 1.75M12.75 3.25 14 4.5"/>',
  puzzle: '<path d="M3.25 5h2.5v-.5a1.5 1.5 0 0 1 3 0V5h2.5v2.5h.5a1.5 1.5 0 0 1 0 3h-.5V13h-8z"/>',
  'puzzle-off': '<path d="M3.25 5h2.5v-.5a1.5 1.5 0 0 1 3 0V5h2.5v2.5h.5a1.5 1.5 0 0 1 0 3h-.5V13h-8z"/><path d="m1.75 1.75 12.5 12.5"/>',
  person: '<circle cx="8" cy="5.5" r="2.75"/><path d="M2.75 13.75c.6-2.75 2.6-4.25 5.25-4.25s4.65 1.5 5.25 4.25"/>',
  cpu: '<rect x="3.75" y="3.75" width="8.5" height="8.5" rx="1.5"/><path d="M6.25 6.25h3.5v3.5h-3.5z"/><path d="M6.5 1.75v2M9.5 1.75v2M6.5 12.25v2M9.5 12.25v2M1.75 6.5h2M1.75 9.5h2M12.25 6.5h2M12.25 9.5h2"/>',
  disk: '<rect x="2.25" y="4.25" width="11.5" height="7.5" rx="1.5"/><path d="M2.25 8.75h11.5"/>' + dot(11, 10.25, 0.7),
  gauge: '<path d="M2.75 11.75a5.25 5.25 0 0 1 10.5 0"/><path d="m8 11.75 2.6-3"/>' + dot(8, 11.75, 0.9),
  bars: '<path d="M2.25 13.75h11.5M3.75 11.25v-3.5M6.5 11.25v-6M9.25 11.25V3.25M12 11.25v-5"/>',
  log: '<rect x="2.75" y="2.25" width="10.5" height="11.5" rx="1.5"/><path d="M5.25 5.5h5.5M5.25 8h5.5M5.25 10.5h3"/>',
  plug: '<path d="M6 1.75v2.75M10 1.75v2.75"/><path d="M4.25 4.5h7.5v2.75a3.75 3.75 0 0 1-7.5 0z"/><path d="M8 11v3.25"/>',
  server: '<rect x="2.25" y="2.5" width="11.5" height="4.5" rx="1.25"/><rect x="2.25" y="9" width="11.5" height="4.5" rx="1.25"/>' + dot(5, 4.75, 0.75) + dot(5, 11.25, 0.75),
  message: '<path d="M12.75 3.25h-9.5a1.5 1.5 0 0 0-1.5 1.5v5.5a1.5 1.5 0 0 0 1.5 1.5H9l3 2.25v-2.25h.75a1.5 1.5 0 0 0 1.5-1.5v-5.5a1.5 1.5 0 0 0-1.5-1.5z"/>' + dot(5.25, 7.5, 0.8) + dot(8, 7.5, 0.8) + dot(10.75, 7.5, 0.8),
  tray: '<path d="M2.25 8.75 4 3.5a1 1 0 0 1 .95-.75h6.1a1 1 0 0 1 .95.75l1.75 5.25v3.5a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M2.25 8.75h3l1 1.5h3.5l1-1.5h3"/>',
  globe: '<circle cx="8" cy="8" r="5.75"/><path d="M2.25 8h11.5M8 2.25c1.6 1.6 2.4 3.5 2.4 5.75S9.6 12.15 8 13.75C6.4 12.15 5.6 10.25 5.6 8S6.4 3.85 8 2.25z"/>',
  grid: '<rect x="2.25" y="2.25" width="5" height="5" rx="1.25"/><rect x="8.75" y="2.25" width="5" height="5" rx="1.25"/><rect x="2.25" y="8.75" width="5" height="5" rx="1.25"/><rect x="8.75" y="8.75" width="5" height="5" rx="1.25"/>',
  list: '<path d="M5.75 4h8M5.75 8h8M5.75 12h8"/>' + dot(2.75, 4, 0.85) + dot(2.75, 8, 0.85) + dot(2.75, 12, 0.85),
  calendar: '<rect x="2.25" y="3.25" width="11.5" height="10.5" rx="1.5"/><path d="M2.25 6.75h11.5M5.25 1.75v3M10.75 1.75v3"/>',
  folder: '<path d="M2.25 4.25a1.5 1.5 0 0 1 1.5-1.5h2.5l1.5 1.75h4.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5z"/>',
  // Composer (rev-ux-2: Capiz's own line glyphs instead of the extension's pixel icons)
  paperclip: '<path d="M12.6 7.6 8 12.2a2.9 2.9 0 0 1-4.1-4.1l5-5a1.95 1.95 0 0 1 2.75 2.75l-4.85 4.85a.95.95 0 0 1-1.35-1.35l4.3-4.3"/>',
  mic: '<rect x="5.75" y="1.75" width="4.5" height="7.5" rx="2.25"/><path d="M3.5 7.75a4.5 4.5 0 0 0 9 0M8 12.25v2"/>',
  send: '<path d="M8 13.25V3M3.75 7.25 8 3l4.25 4.25"/>',
  waveform: '<path d="M2.25 7v2M5 4.75v6.5M8 2.5v11M11 4.75v6.5M13.75 7v2"/>',
  headphones: '<path d="M2.75 11V8.25a5.25 5.25 0 0 1 10.5 0V11"/><rect x="2.25" y="9.25" width="3" height="4.5" rx="1.25"/><rect x="10.75" y="9.25" width="3" height="4.5" rx="1.25"/>',
  compass: '<circle cx="8" cy="8" r="5.75"/><path d="m10.4 5.6-1.45 3.35L5.6 10.4l1.45-3.35z"/>',
  'folder-plus': '<path d="M2.25 4.25a1.5 1.5 0 0 1 1.5-1.5h2.5l1.5 1.75h4.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M8 7v4M6 9h4"/>',
  terminal: '<rect x="2" y="2.75" width="12" height="10.5" rx="1.5"/><path d="m4.75 6.25 2 1.75-2 1.75M8.25 10h3"/>',
  dot: dot(8, 8, 2.25),
  // Stage 3 (DESIGN-3 §12): rooms, threads, composer and drop glyphs, drawn for Capiz in the same style.
  room: '<rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3"/><circle cx="5.1" cy="7.1" r="1.2"/><circle cx="8" cy="5.9" r="1.2"/><circle cx="10.9" cy="7.1" r="1.2"/><path d="M3.6 11.6c.3-1.05.8-1.7 1.5-1.7M12.4 11.6c-.3-1.05-.8-1.7-1.5-1.7M6.05 11.35c.35-1.45 1.05-2.2 1.95-2.2s1.6.75 1.95 2.2"/>',
  thread: '<path d="M4.25 2.25v11.5"/><path d="M4.25 6.25c0 2.75 1.75 4.25 4.5 4.25h4.25"/><path d="m10.9 8.35 2.15 2.15-2.15 2.15"/>',
  capture: '<path d="M2.25 5.5V3.75a1.5 1.5 0 0 1 1.5-1.5H5.5M10.5 2.25h1.75a1.5 1.5 0 0 1 1.5 1.5V5.5M13.75 10.5v1.75a1.5 1.5 0 0 1-1.5 1.5H10.5M5.5 13.75H3.75a1.5 1.5 0 0 1-1.5-1.5V10.5"/>',
  at: '<circle cx="8" cy="8" r="2.4"/><path d="M10.4 6.1v2.65a1.65 1.65 0 0 0 3.3 0V8a5.75 5.75 0 1 0-2.3 4.6"/>',
  slash: '<rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3"/><path d="m9.6 4.75-3.2 6.5"/>',
  drop: '<path d="M2.25 8.75v3.5a1.5 1.5 0 0 0 1.5 1.5h8.5a1.5 1.5 0 0 0 1.5-1.5v-3.5"/><path d="M5.25 8.75h5.5"/><path d="M8 1.75v5.5M5.9 5.15 8 7.25l2.1-2.1"/>',
  direct: '<path d="M8 2.75c3.2 0 5.75 2.1 5.75 4.75S11.2 12.25 8 12.25c-.72 0-1.4-.1-2.04-.3L2.75 13.25l.92-2.62C2.77 9.8 2.25 8.7 2.25 7.5 2.25 4.85 4.8 2.75 8 2.75z"/>' + dot(8, 7.5, 1.1),
  steer: '<path d="M4.25 13.75V9.25a4.25 4.25 0 0 1 4.25-4.25h4.75"/><path d="m10.9 2.75 2.35 2.25-2.35 2.25"/>',
  queue: '<path d="M2.25 4h7.5M2.25 8h7.5M2.25 12h4.75"/><path d="M12.25 6v7M10.15 10.9l2.1 2.1 2.1-2.1"/>',
  // The 16 monogram marks (DESIGN-3 §3.4), Capiz's own drawings; ids are MARK_IDS below.
  'mark:spark': '<path d="M7 2.25c.45 2.6 1.65 3.8 4.25 4.25C8.65 6.95 7.45 8.15 7 10.75 6.55 8.15 5.35 6.95 2.75 6.5 5.35 6.05 6.55 4.85 7 2.25z"/><path d="M12.25 10.25v3.5M10.5 12h3.5"/>',
  'mark:leaf': '<path d="M3 13c0-5.6 3.55-9.8 10-10 .2 6.45-3.95 10-9.3 10z"/><path d="M3 13 8.75 7.25"/>',
  'mark:compass': '<circle cx="8" cy="8" r="5.75"/><path d="m8 4.25 1.6 3.75L8 11.75 6.4 8z"/>',
  'mark:book': '<path d="M2.25 3.5h3.5A2.25 2.25 0 0 1 8 5.75v7.5a1.75 1.75 0 0 0-1.75-1.75h-4z"/><path d="M13.75 3.5h-3.5A2.25 2.25 0 0 0 8 5.75v7.5a1.75 1.75 0 0 1 1.75-1.75h4z"/>',
  'mark:wrench': '<path d="M13.25 4.85a3.25 3.25 0 0 1-4.3 3.05l-4.4 4.4a1.3 1.3 0 0 1-1.85-1.85l4.4-4.4a3.25 3.25 0 0 1 3.05-4.3L8.6 3.4l.5 1.75 1.75.5z"/>',
  'mark:bell': '<path d="M4 11.25V7.5a4 4 0 0 1 8 0v3.75l1.25 1.25H2.75z"/><path d="M6.5 13.75a1.6 1.6 0 0 0 3 0"/>',
  'mark:house': '<path d="M2.25 7.25 8 2.5l5.75 4.75"/><path d="M3.75 6.1v7.15h8.5V6.1"/><path d="M6.6 13.25v-3.5h2.8v3.5"/>',
  'mark:chart': '<path d="M2.25 2.25v11.5h11.5"/><path d="m4.75 10.25 2.75-3 2.25 1.75 3.5-4.5"/>',
  'mark:pen': '<path d="M8 1.75 12 6.1 8 14.25 4 6.1z"/><path d="M8 14.25V9"/>' + dot(8, 7.6, 0.9),
  'mark:note': '<path d="M3.25 2.25h9.5v8l-3.5 3.5h-6z"/><path d="M12.75 10.25h-3.5v3.5"/><path d="M5.5 5.5h5M5.5 8h3.5"/>',
  'mark:globe': '<circle cx="8" cy="8" r="5.75"/><path d="M8 2.25c-1.7 1.6-2.55 3.5-2.55 5.75S6.3 12.15 8 13.75c1.7-1.6 2.55-3.5 2.55-5.75S9.7 3.85 8 2.25zM2.55 6.25h10.9M2.55 9.75h10.9"/>',
  'mark:shield': '<path d="M8 1.75 13 3.75V8c0 2.9-2 5-5 6.25C5 13 3 10.9 3 8V3.75z"/><path d="m5.75 8.1 1.55 1.55 3-3.1"/>',
  'mark:flask': '<path d="M6.25 2.25h3.5M6.75 2.25v4L3.05 12.5a1 1 0 0 0 .87 1.5h8.16a1 1 0 0 0 .87-1.5L9.25 6.25v-4"/><path d="M4.8 9.75h6.4"/>',
  'mark:camera': '<path d="M2.25 5.75a1.5 1.5 0 0 1 1.5-1.5h1.5l1.25-1.75h3l1.25 1.75h1.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5z"/><circle cx="8" cy="8.75" r="2.25"/>',
  'mark:cup': '<path d="M2.75 5.75h8.5v3.5A3.75 3.75 0 0 1 7.5 13h-1a3.75 3.75 0 0 1-3.75-3.75z"/><path d="M11.25 6.75H12a1.75 1.75 0 0 1 0 3.5h-.9"/><path d="M5.5 1.75v2M8.5 1.75v2"/>',
  'mark:moon': '<path d="M13.25 9.75A5.75 5.75 0 0 1 6.25 2.75a5.75 5.75 0 1 0 7 7z"/>',
};

/** The 16 monogram mark ids (DESIGN-3 §3.4), in picker order; their glyphs are 'mark:<id>'. */
export const MARK_IDS = Object.freeze(['spark', 'leaf', 'compass', 'book', 'wrench', 'bell', 'house', 'chart', 'pen', 'note', 'globe', 'shield', 'flask', 'camera', 'cup', 'moon']);

const registry = new Map(Object.entries(GLYPHS));

/** Every shared glyph name (page-local ones excluded). */
export const ICON_NAMES = Object.freeze(Object.keys(GLYPHS));

/** True when a glyph with this name exists (shared or registered). */
export function hasIcon(name) {
  return registry.has(String(name || ''));
}

/** The inner SVG markup of a glyph ('' when unknown). */
export function iconInner(name) {
  return registry.get(String(name || '')) || '';
}

/** A complete <svg> string (aria-hidden) for a glyph at `size` px. */
export function iconSVG(name, size = 16) {
  const inner = iconInner(name) || iconInner('dot');
  const px = Number(size) > 0 ? Number(size) : 16;
  return `<svg viewBox="0 0 16 16" width="${px}" height="${px}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;
}

/** Register page-local glyphs. Keys must be '<page>:<name>'; values are the inner SVG markup (16×16 grid). */
export function registerIcons(map) {
  for (const [name, markup] of Object.entries(map || {})) {
    if (!/^[a-z0-9-]+:[a-z0-9-]+$/.test(name)) {
      console.warn(`Capiz icons: page glyph names need a '<page>:' prefix (${name})`);
      continue;
    }
    if (typeof markup !== 'string' || /<script|on[a-z]+=|javascript:/i.test(markup)) continue;
    registry.set(name, markup);
  }
}
