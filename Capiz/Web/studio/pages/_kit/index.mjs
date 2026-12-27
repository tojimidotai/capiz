// Capiz: the component gallery (dev page `_kit`, BUILD-PLAN §7 F0a). Every kit component in each of its
// states, inside a real page frame, so the look can be reviewed in every theme before the pages are built and the
// harness can screenshot it: __hsStudio.go('_kit', { tab: 'controls' | 'lists' | 'feedback' | 'forms' | 'team' }).
// The 'team' tab holds the Stage 3 components (DESIGN-3 §3.2-3.4, §12): avatars in every state, stacks, room tiles,
// the palette (floating and attached), popover, split buttons, meters, attachment tiles, swatches, glyph picker, menu
// subtitles and an editor sheet that joins the unsaved-changes list.
// Copy here is developer-facing sample text (invented), not product copy.

export const page = Object.freeze({
  id: '_kit',
  title: 'Component gallery',
  icon: 'spark',
  scope: 'profile',
  tabs: Object.freeze([
    { id: 'controls', title: 'Controls' },
    { id: 'lists', title: 'Lists' },
    { id: 'feedback', title: 'States' },
    { id: 'forms', title: 'Forms' },
    { id: 'team', title: 'Stage 3' },
  ]),
  defaultTab: 'controls',
  css: ['./kit-gallery.css'],
});

const SAMPLE_IMAGE = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7c5cff"/><stop offset="1" stop-color="#22c3a6"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/><circle cx="22" cy="24" r="7" fill="#fff" fill-opacity=".85"/><path d="M6 56 26 34l10 10 8-8 14 20z" fill="#fff" fill-opacity=".7"/></svg>')}`;

// An invented face for the gallery (a soft blob with two eyes); real faces come from team/identity.mjs.
const SAMPLE_FACE = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M32 9c13 0 22 9 22 22 0 14-9 24-22 24S10 45 10 31C10 18 19 9 32 9z" fill="#e3a43c"/><circle cx="25" cy="29" r="3.2" fill="#1c1830"/><circle cx="39" cy="29" r="3.2" fill="#1c1830"/><path d="M25 40c4 3 10 3 14 0" stroke="#1c1830" stroke-width="2.6" fill="none" stroke-linecap="round"/></svg>')}`;

const SAMPLE_MARKDOWN = `## Morning forecast

Brief, plain-language weather for the places you care about.

- Reads your saved locations
- Sends one short note at **7:30**
- Links to the [full forecast](https://example.com/forecast)

\`\`\`json
{ "units": "metric", "places": 3 }
\`\`\``;

const SAMPLE_LOG = [
  '=== doctor started 2026-12-20 10:00:00 ===',
  'INFO  config.yaml found',
  'INFO  2 agents served: default, juniper',
  'WARNING  memory usage at 80% for juniper',
  'DEBUG  skipped optional check: docker (not installed)',
  'ERROR  provider probe failed: connection refused (local model server is off)',
  'INFO  finished in 2.4 s',
];

const MARKS = ['spark', 'leaf', 'compass', 'book', 'wrench', 'bell', 'house', 'chart', 'pen', 'note', 'globe', 'shield', 'flask', 'camera', 'cup', 'moon'];

export async function mount(root, ctx) {
  const { kit, fmt } = ctx;
  const h = kit.h;
  let tab = page.defaultTab;
  const counts = {};

  const search = kit.searchField({ placeholder: 'Search the gallery', onInput: (text) => { searchText = text; } });
  let searchText = '';
  const category = kit.popup({ label: 'Category', prefix: 'Category:', items: [{ id: 'all', title: 'All' }, { id: 'tools', title: 'Tools' }, { id: 'voice', title: 'Voice' }], value: 'all' });
  const sort = kit.popup({ label: 'Sort', prefix: 'Sort:', items: [{ id: 'recommended', title: 'Recommended' }, { id: 'name', title: 'Name' }], value: 'recommended', countsAsFilter: false });
  const filters = kit.filterMenu({ items: [{ id: 'installed', title: 'Installed only' }, { id: 'mac', title: 'Works on this Mac', checked: true }] });

  const frame = kit.pageFrame({
    page: '_kit',
    title: page.title,
    subtitle: 'Every page component, in each state',
    icon: 'spark',
    scope: ctx.scope,
    tabs: page.tabs.map((item) => ({ ...item })),
    tab,
    onTab: (id) => { show(id); ctx.noteTab?.(id); },
    primary: { label: 'Primary action', icon: 'plus', onClick: () => kit.toast({ kind: 'success', title: 'Primary action', detail: 'This is how a page reports a finished action.' }) },
    overflow: () => [
      { id: 'refresh', title: 'Refresh' },
      { id: 'sort-name', title: 'Sort by name', checked: true },
      { separator: true },
      { id: 'archive', title: 'Archive board…', enabled: false, disabledReason: 'The default board stays' },
      { id: 'reset', title: 'Reset gallery state' },
    ],
    onOverflow: (id) => kit.toast({ kind: 'info', title: `Menu item: ${id}` }),
    toolbar: [search, filters, category, sort],
    onRefresh: () => frame.setFreshness(new Date()),
  });
  frame.setFreshness(Date.now() - 60_000);
  frame.setActivity(1, () => openActivity(), 'Installing 1');
  root.append(frame.root);

  const panes = new Map();
  const inspector = kit.inspector(frame, { onClose: () => { selectedCard?.setSelected(false); selectedRow?.setSelected(false); } });
  let selectedCard = null;
  let selectedRow = null;

  // ---------- helpers ----------
  const specimen = (label, ...items) => kit.row({ title: label, accessory: h('div', { class: 'hs-gallery-specimen' }, ...items) });
  const note = (text) => h('p', { class: 'hs-gallery-note', text });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function inspectorContent(title) {
    return h('div', { class: 'hs-gallery-insp' },
      h('div', { class: 'hs-gallery-insp-head' }, kit.imageTile({ src: SAMPLE_IMAGE, name: title, size: 44 }).el,
        h('div', null, h('strong', { text: title }), h('p', { text: 'Official · Tools · v1.4' }))),
      h('div', { class: 'hs-gallery-insp-actions' }, kit.button({ label: 'Install', kind: 'primary', icon: 'download' }).el, kit.button({ label: 'Open docs', kind: 'secondary', icon: 'external' }).el),
      kit.insetGroup({ title: 'What it adds', rows: [kit.row({ kv: true, title: 'Tools', meta: 'get_forecast, get_alerts' }), kit.row({ kv: true, title: 'Needs keys', meta: 'WEATHER_API_KEY' }), kit.row({ kv: true, title: 'Works on', meta: 'macOS · Linux' })] }).el,
      kit.notInStudio({ kind: 'desktop-half' }),
      kit.markdown(SAMPLE_MARKDOWN));
  }

  function openActivity() {
    const act = kit.activity({
      title: 'Install Weather brief',
      phases: [{ afterMs: 0, text: 'Reading the plugin…' }, { afterMs: 1500, text: 'Installing…' }, { afterMs: 3000, text: 'Loading into Hermes…' }],
      log: true,
      onStop: async () => { await sleep(300); act.fail(Object.assign(new Error('Stopped by you.'), { kind: 'refused' })); },
      onHide: () => kit.toast({ kind: 'info', title: 'Still installing', detail: 'Hermes keeps working; Capiz tells you when it ends.' }),
    });
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      act.appendLines([`step ${n}: ${['resolving source', 'checking capabilities', 'copying files', 'loading tools'][n % 4]}`]);
      if (n >= 8) { clearInterval(timer); act.done({ ok: true, title: 'Weather brief is installed', detail: 'Ready with your next chat.' }); }
    }, 600);
    act.result.then(() => clearInterval(timer));
  }

  // ---------- Controls ----------
  function buildControls() {
    const buttons = kit.insetGroup({
      title: 'Buttons',
      footer: 'Primary is the page’s one accent action; destructive fills red only inside a confirm.',
      rows: [
        specimen('Primary', kit.button({ label: 'Install', kind: 'primary', icon: 'download' }).el, kit.button({ label: 'Installing…', kind: 'primary', busy: true }).el, kit.button({ label: 'Install', kind: 'primary', disabled: true, disabledReason: 'Read-only test: changes are turned off.' }).el),
        specimen('Secondary', kit.button({ label: 'Check for updates', icon: 'refresh' }).el, kit.button({ label: 'Busy', busy: true }).el, kit.button({ label: 'Disabled', disabled: true }).el, kit.button({ icon: 'more', ariaLabel: 'More actions' }).el),
        specimen('Plain and destructive', kit.button({ label: 'Open Skills', kind: 'plain', icon: 'chevron-right' }).el, kit.button({ label: 'Remove…', kind: 'destructive', icon: 'trash' }).el, kit.button({ label: 'Delete', kind: 'destructive-filled' }).el),
        specimen('Sizes', kit.button({ label: 'Small', size: 'small' }).el, kit.button({ label: 'Regular' }).el, kit.button({ label: 'Large', size: 'large', kind: 'primary' }).el),
      ],
    });
    const failing = kit.toggle({ checked: true, label: 'Rolls back', onChange: async () => { await sleep(700); throw Object.assign(new Error('Hermes refused the change (sample).'), { kind: 'refused' }); } });
    const slow = kit.toggle({ checked: false, label: 'Slow', onChange: async () => { await sleep(1500); } });
    const pending = kit.toggle({ checked: true, label: 'Pending' });
    pending.setPending(true);
    const readOnlySwitch = kit.toggle({ checked: true, label: 'Read-only' });
    readOnlySwitch.setDisabled(true, 'Read-only test: changes are turned off.');
    const switches = kit.insetGroup({
      title: 'Switches',
      rows: [
        kit.row({ leading: 'skills', title: 'csv-tools', subtitle: 'Read, clean and chart CSV files', accessory: kit.toggle({ checked: true, label: 'csv-tools' }) }),
        kit.row({ leading: 'tools', title: 'Turns on after a pause', subtitle: 'Optimistic flip, spinner in the knob until Hermes answers', accessory: slow }),
        kit.row({ leading: 'warning', title: 'Rolls back on failure', subtitle: 'Flips back, shakes once and shows the server message', accessory: failing }),
        kit.row({ leading: 'clock', title: 'Waiting for Hermes', subtitle: 'Input ignored until the call settles', accessory: pending }),
        kit.row({ leading: 'lock', title: 'Disabled with a reason', subtitle: 'Hover for the tooltip', accessory: readOnlySwitch }),
        specimen('Labelled', kit.toggle({ checked: true, label: 'Lanes by agent', showLabel: true }).el, kit.toggle({ checked: false, label: 'Show archived', showLabel: true }).el),
        specimen('Checkbox', kit.checkbox({ label: 'Don’t ask again for this page' }).el, kit.checkbox({ label: 'Off with a reason', disabled: true, help: 'Read-only test: changes are turned off.' }).el),
      ],
    });
    const seg = kit.segmented({ items: [{ id: 'all', title: 'All' }, { id: 'unread', title: 'Unread', count: 3 }, { id: 'off', title: 'Disabled', disabled: true }], value: 'unread', role: 'radiogroup', ariaLabel: 'Filter' });
    const pickers = kit.insetGroup({
      title: 'Pickers',
      rows: [
        specimen('Segmented', seg.el),
        specimen('Pop-up buttons', kit.popup({ label: 'Category', prefix: 'Category:', items: [{ id: 'tools', title: 'Tools' }, { id: 'voice', title: 'Voice' }], value: 'tools' }).el, kit.popup({ label: 'Agent', items: [{ id: 'default', title: 'default' }, { id: 'bumble', title: 'bumble' }], value: 'bumble', icon: 'person' }).el),
        specimen('Filter', kit.filterMenu({ items: [{ id: 'a', title: 'Installed only', checked: true }, { id: 'b', title: 'Updates only' }] }).el),
        specimen('Search', kit.searchField({ placeholder: 'Search 3,171 plugins', value: 'weather' }).el),
      ],
    });
    const badges = kit.insetGroup({
      title: 'Badges, status and capsules',
      rows: [
        specimen('Badges', kit.badge({ text: 'Neutral' }), kit.badge({ text: 'Official', tone: 'accent' }), kit.badge({ text: 'Installed', tone: 'ok' }), kit.badge({ text: 'Update', tone: 'warn', dot: true }), kit.badge({ text: 'Removed', tone: 'danger' }), kit.badge({ text: 'Verified', tone: 'outline-ok' })),
        specimen('Status', kit.statusDot({ tone: 'ok', pulse: true, label: 'Connected' }), kit.statusDot({ tone: 'warn', label: 'Needs setup' }), kit.statusDot({ tone: 'danger', label: 'Failed' }), kit.statusDot({ tone: 'neutral', label: 'Off' }), kit.statusDot({ tone: 'ok', label: 'Ready (label hidden)', labelHidden: true })),
        specimen('Capsules', kit.capsule({ text: 'Read-only test', tone: 'readonly' }), kit.capsule({ text: 'Offline' }), kit.capsule({ text: 'Needs newer Hermes', tone: 'warn' }), kit.capsule({ text: 'Safe', tone: 'ok' }), kit.capsule({ text: 'Dangerous', tone: 'danger' })),
      ],
    });
    const loading = kit.imageTile({ name: 'Loading tile', size: 36 });
    loading.el.dataset.state = 'loading';
    const tiles = kit.insetGroup({
      title: 'Tiles',
      footer: 'Remote images load through Capiz’s network rules; the monogram stays while loading, on error and offline.',
      rows: [
        specimen('Monograms', kit.monogram('Weather brief', { size: 36 }), kit.monogram('csv-tools', { size: 36, glyph: 'tools' }), kit.monogram('Voice studio', { size: 36 }), kit.monogram('notes', { size: 36 }), kit.monogram('bumble', { shape: 'circle', size: 36 }), kit.monogram('Telegram', { size: 36, glyph: 'message' })),
        specimen('Image tiles', kit.imageTile({ src: SAMPLE_IMAGE, name: 'Loaded image', size: 36 }).el, loading.el, kit.imageTile({ src: 'https://images.invalid/logo.png', name: 'Blocked host', size: 36 }).el, kit.imageTile({ src: SAMPLE_IMAGE, name: 'Circle', size: 36, shape: 'circle' }).el),
      ],
    });
    return [buttons.el, switches.el, pickers.el, badges.el, tiles.el];
  }

  // ---------- Lists and cards ----------
  function buildLists() {
    const rows = [
      kit.row({ id: 'r1', leading: kit.monogram('Weather brief', { size: 24 }), title: 'Weather brief', subtitle: 'Morning forecasts in plain words', meta: 'v1.4', accessory: 'chevron', onOpen: (event, handle) => openRow(handle, 'Weather brief') }),
      kit.row({ id: 'r2', leading: kit.monogram('csv-tools', { size: 24 }), title: 'csv-tools', subtitle: 'catalog · wx connected', accessory: kit.badge({ text: 'Update', tone: 'accent' }), onOpen: (event, handle) => openRow(handle, 'csv-tools') }),
      kit.row({ id: 'r3', leading: kit.monogram('Reading voice', { size: 24 }), title: 'Reading voice', subtitle: 'v2.0 · Desktop part', accessory: kit.toggle({ checked: false, label: 'Reading voice' }), onOpen: (event, handle) => openRow(handle, 'Reading voice') }),
      kit.row({ id: 'r4', leading: 'server', title: 'Running a check', meta: '0:12', accessory: kit.spinner({ size: 14, label: 'Working' }) }),
      kit.row({ id: 'r5', leading: 'archive', title: 'hermes-backup-2026-12-18.zip', meta: '48.2 MB', accessory: kit.button({ label: 'Save a copy…', size: 'small' }), menu: () => [{ id: 'reveal', title: 'Reveal in Finder' }, { id: 'copy', title: 'Copy path' }, { separator: true }, { id: 'delete', title: 'Delete…' }] }),
      kit.row({ id: 'r6', leading: 'lock', title: 'A disabled row', subtitle: 'Not available in this state', disabled: true }),
    ];
    const group = kit.insetGroup({ title: 'Installed', count: rows.length, footer: 'Right-click a row for its menu; ↑/↓ move between rows.', rows });
    const collapsible = kit.insetGroup({ title: 'Built in', count: 2, collapsible: true, collapsedKey: 'kit.builtin', rows: [
      kit.row({ leading: kit.monogram('Kanban', { size: 24 }), title: 'Kanban', subtitle: 'bundled', accessory: kit.toggle({ checked: true, label: 'Kanban' }) }),
      kit.row({ leading: kit.monogram('Memory curator', { size: 24 }), title: 'Memory curator', subtitle: 'bundled', accessory: kit.toggle({ checked: true, label: 'Memory curator' }) }),
    ] });
    const cardData = [
      { id: 'c1', title: 'Weather brief', byline: 'Hermes team', tier: 'Official', tone: 'accent', body: 'Morning forecasts in plain words for your saved places, delivered before you wake.', foot: 'v1.4', acc: kit.badge({ text: 'Installed', tone: 'ok' }), image: true },
      { id: 'c2', title: 'CSV tools', byline: 'csvfolk', tier: 'Verified', tone: 'outline-ok', body: 'Read, clean and chart CSV files without leaving the chat.', foot: 'v0.9', acc: kit.badge({ text: 'Update', tone: 'accent' }) },
      { id: 'c3', title: 'Voice studio', byline: 'community', tier: 'Community', tone: 'neutral', body: 'Speak replies with custom voices and per-agent styles.', foot: 'Needs Hermes 1.1', acc: null },
      { id: 'c4', title: 'Garden planner', byline: 'greenhands', tier: 'Community', tone: 'neutral', body: 'Plans sowing dates from your local frost calendar.', foot: 'v0.3', acc: null },
      { id: 'c5', title: 'Old exporter', byline: 'retired', tier: 'Community', tone: 'neutral', body: 'Removed from the catalog after a security report.', foot: 'Removed Dec 2', acc: kit.badge({ text: 'Removed', tone: 'danger' }) },
      { id: 'c6', title: 'Release notes', byline: 'Hermes team', tier: 'Official', tone: 'accent', body: 'Summarises what changed in a repository since the last tag.', foot: 'v2.1', acc: null },
    ];
    counts.cards = cardData.length;
    const grid = kit.cardGrid({ items: cardData, renderItem: (item) => {
      const media = item.image ? kit.imageTile({ src: SAMPLE_IMAGE, name: item.title, size: 36 }) : kit.monogram(item.title, { size: 36, glyph: item.id === 'c3' ? 'message' : undefined });
      const handle = kit.card({ id: item.id, media, title: item.title, byline: item.byline, badges: [kit.badge({ text: item.tier, tone: item.tone })], body: item.body, footer: item.foot, accessory: item.acc,
        onOpen: () => openCard(handle, item.title) });
      if (item.id === 'c2') { handle.setSelected(true); selectedCard = handle; }
      return handle;
    } });
    return [group.el, collapsible.el, h('div', { class: 'hs-gallery-caption', text: 'Card grid' }), grid.el];
  }

  function openRow(handle, title) {
    selectedRow?.setSelected(false);
    selectedCard?.setSelected(false);
    selectedRow = handle;
    handle.setSelected(true);
    inspector.open(inspectorContent(title), { title, actions: [kit.button({ icon: 'external', ariaLabel: 'Open docs', size: 'small' })] });
  }

  function openCard(handle, title) {
    selectedRow?.setSelected(false);
    selectedCard?.setSelected(false);
    selectedCard = handle;
    handle.setSelected(true);
    inspector.open(inspectorContent(title), { title });
  }

  // ---------- States and sheets ----------
  function buildFeedback() {
    const err = (kind, message) => kit.errorState({ error: Object.assign(new Error(message), { kind }), onRetry: () => kit.toast({ kind: 'info', title: 'Retry pressed' }) });
    const sheets = kit.insetGroup({
      title: 'Sheets, confirms and toasts',
      rows: [
        specimen('Sheets', kit.button({ label: 'Open sheet…', onClick: openSheet }).el, kit.button({ label: 'Confirm…', kind: 'destructive', onClick: async () => { const ok = await kit.confirm({ title: 'Delete “Morning briefing”?', message: 'The routine and its schedule are removed.', bullets: ['Stops it on every agent’s chat apps', 'Can’t be undone.'], confirmLabel: 'Delete' }); kit.toast({ kind: ok ? 'success' : 'info', title: ok ? 'Deleted (sample)' : 'Cancelled' }); } }).el,
          kit.button({ label: 'Typed confirm…', kind: 'destructive', onClick: async () => { const ok = await kit.confirm({ title: 'Reset all memory for bumble?', message: 'Every saved memory for this agent is erased.', requireText: 'reset', confirmLabel: 'Reset memory', scope: 'Affects only bumble.', scopeIcon: 'person' }); kit.toast({ kind: ok ? 'warning' : 'info', title: ok ? 'Reset (sample)' : 'Cancelled' }); } }).el),
        specimen('Review', kit.button({ label: 'Consent…', onClick: async () => { const answer = await kit.consent({ title: 'Install Weather brief for bumble', intro: 'It asks for these permissions:', items: [{ label: 'Read files you share with it', description: 'Only files attached to a chat.' }, { label: 'Run scheduled background work', description: 'Up to once an hour.' }], source: 'From github.com/example/weather-brief at 3f9a1c' }); kit.toast({ kind: 'info', title: `Consent: ${answer}` }); } }).el,
          kit.button({ label: 'Activity…', onClick: openActivity }).el),
        specimen('Toasts', kit.button({ label: 'Info', size: 'small', onClick: () => kit.toast({ kind: 'info', title: 'Catalog refreshed', detail: '3,171 plugins.' }) }).el, kit.button({ label: 'Success', size: 'small', onClick: () => kit.toast({ kind: 'success', title: 'Weather brief installed for bumble', action: { label: 'Open', onClick: () => {} } }) }).el,
          kit.button({ label: 'Warning', size: 'small', onClick: () => kit.toast({ kind: 'warning', title: 'Needs a Hermes restart', detail: 'Restart from the System page when you are ready.' }) }).el, kit.button({ label: 'Error', size: 'small', onClick: () => kit.toast({ kind: 'error', title: 'Hermes refused this request', detail: 'The plugin source moved (sample).' }) }).el),
      ],
    });
    const empty = h('div', { class: 'hs-gallery-panel' }, kit.emptyState({ icon: 'routines', title: 'No routines yet', message: 'Routines run a prompt on a schedule and send the result to your Inbox or a chat app.', actions: [{ label: 'New routine', kind: 'primary', icon: 'plus' }, { label: 'Browse templates' }] }));
    const errors = h('div', { class: 'hs-gallery-stack' },
      err('offline', 'The management connection closed. Capiz will reconnect.'),
      err('refused', 'Plugin install refused: the source has a dangerous scan verdict.'),
      err('not_found', 'That routine no longer exists.'),
      err('unknown_method', 'This Hermes does not have /api/curator yet.'),
      err('server', 'Internal error while reading the catalog.'),
      kit.errorState({ error: Object.assign(new Error('x'), { kind: 'readonly', host: 'hermes-assets.nousresearch.com', tier: 'B1' }) }),
      kit.readOnlyState({ what: 'write' }));
    const callouts = h('div', { class: 'hs-gallery-stack' },
      kit.notInStudio({ kind: 'desktop-half' }),
      kit.notInStudio({ kind: 'desktop-only' }),
      kit.infoCallout({ title: 'Looking for skills?', text: 'They live on the Skills page.', action: { label: 'Open Skills', icon: 'chevron-right' } }),
      kit.infoCallout({ tone: 'warn', title: 'Contacts github.com', text: 'Checking for updates reads each plugin’s source.' }),
      kit.infoCallout({ tone: 'ok', title: 'Up to date', text: 'All 12 plugins are current.' }),
      kit.scanReport({ verdict: 'caution', policy: 'allow', findings: [{ severity: 'medium', file: 'tools/fetch.py', line: 42, description: 'Makes network requests to a configurable host' }, { severity: 'low', file: 'SKILL.md', line: 3, description: 'Mentions a shell command' }], raw: 'scanner 2.3\nverdict: caution\n2 findings' }));
    const skeletons = h('div', { class: 'hs-gallery-stack' }, kit.skeleton({ kind: 'rows', count: 3 }), kit.skeleton({ kind: 'cards', count: 3 }));
    return [sheets.el, h('div', { class: 'hs-gallery-caption', text: 'Empty state' }), empty, h('div', { class: 'hs-gallery-caption', text: 'Errors and read-only' }), errors,
      h('div', { class: 'hs-gallery-caption', text: 'Callouts and scan report' }), callouts, h('div', { class: 'hs-gallery-caption', text: 'Skeletons' }), skeletons];
  }

  function openSheet() {
    const nameField = kit.field({ label: 'Name', help: 'Shown in the routine list.', control: kit.textInput({ value: 'Morning briefing' }) });
    const scheduleField = kit.field({ label: 'Schedule', control: kit.popup({ label: 'Schedule', items: [{ id: 'daily', title: 'Every day' }, { id: 'weekday', title: 'Weekdays' }], value: 'daily' }) });
    const keyField = kit.field({ label: 'API key', help: 'Sent once and never shown again.', control: kit.secretInput({ isSet: true }) });
    const handle = kit.sheet({
      title: 'Edit routine',
      subtitle: 'Changes apply from the next run.',
      body: kit.h('div', { class: 'hs-k-form' }, nameField.el, scheduleField.el, keyField.el),
      actions: [
        { id: 'delete', label: 'Delete…', kind: 'destructive' },
        { id: 'cancel', label: 'Cancel', kind: 'cancel' },
        { id: 'save', label: 'Save', kind: 'primary' },
      ],
      onAction: async (id) => {
        if (id === 'save') { await sleep(900); kit.toast({ kind: 'success', title: 'Saved (sample)' }); }
        return true;
      },
    });
    return handle;
  }

  // ---------- Forms and viewers ----------
  function buildForms() {
    const form = kit.schemaForm({ fields: [
      { key: 'region', label: 'Region', type: 'enum', options: ['EU', 'US', 'Asia'], value: 'EU', help: 'Where forecasts are fetched from.' },
      { key: 'units', label: 'Units', type: 'string', value: 'metric' },
      { key: 'places', label: 'Places', type: 'number', value: 3 },
      { key: 'alerts', label: 'Severe weather alerts', type: 'boolean', value: true },
      { key: 'allow', label: 'Allowed chats', type: 'list', value: ['12345678', '87654321'], help: 'One ID per chip; Return adds.' },
      { key: 'api_key', label: 'API key', type: 'secret', is_set: true },
      { key: 'extra', label: 'Extra options', type: 'json', value: { cache: true } },
    ] });
    const invalid = kit.field({ label: 'With an error', control: kit.textInput({ value: 'not a number' }) });
    invalid.setError('Enter a number.');
    const formGroup = h('div', { class: 'hs-gallery-panel' }, form.el, invalid.el, h('div', { class: 'hs-gallery-specimen' }, kit.button({ label: 'Validate', onClick: () => { const ok = form.validate(); kit.toast({ kind: ok ? 'success' : 'warning', title: ok ? 'Valid' : 'Fix the marked fields', detail: JSON.stringify(form.changedValues()) }); } }).el));
    const md = h('div', { class: 'hs-gallery-panel' }, kit.markdown(SAMPLE_MARKDOWN));
    const logs = kit.monoViewer({ lines: SAMPLE_LOG, levels: true });
    return [h('div', { class: 'hs-gallery-caption', text: 'Schema form' }), formGroup, h('div', { class: 'hs-gallery-caption', text: 'Markdown' }), md, h('div', { class: 'hs-gallery-caption', text: 'Log viewer' }), logs.el,
      note(`Formatting samples: ${fmt.relTime(Date.now() - 3_600_000)} · ${fmt.dateTime(Date.now())} · ${fmt.bytes(17_179_869_184)} · ${fmt.num(3171)} · ${fmt.compact(1_234_567)} · ${fmt.duration(192)} · ${fmt.pct(0.42)}`)];
  }

  // ---------- Stage 3 (DESIGN-3 §3.2-3.4, §12) ----------
  const TEAM = [
    { profile: 'bumble', label: 'Bumble', picture: { kind: 'monogram', hue: 'violet', initials: 'Bu' }, description: 'Household helper: bins, groceries and the weekly shop', meta: 'Working' },
    { profile: 'desk', label: 'Desk', picture: { kind: 'monogram', hue: 'teal', mark: 'note' }, description: 'Notes and lists', meta: 'New reply' },
    { profile: 'juniper', label: 'Juniper', picture: { kind: 'face', src: SAMPLE_FACE, color: '#e3a43c' }, description: 'Research lead', meta: '2 h' },
    { profile: 'atlas', label: 'Atlas', picture: { kind: 'image', src: SAMPLE_IMAGE }, description: 'Travel plans and maps', meta: 'Yesterday' },
    { profile: 'quill', label: 'Quill', picture: { kind: 'legacy-shape', color: '#2c7cd8' }, description: 'Writing partner', meta: 'Mon' },
    { profile: 'zed', label: 'Zed', picture: { kind: 'fallback' }, description: 'Fallback picture (initials on the hash hue)', meta: '' },
  ];
  const teamState = { dirtyText: '', dirtyBase: 'Morning briefing' };

  function buildTeam() {
    const av = (opts) => kit.agentAvatar(opts).el;
    const sizes = kit.AVATAR_SIZES;
    const pictures = kit.insetGroup({
      title: 'Agent pictures',
      footer: 'Precedence: Hermes picture, another app’s shape, the Hermes face, then initials on the agent’s hue. Images are always <img> with data: or blob: sources.',
      rows: [
        ...TEAM.map((agent) => specimen(`${agent.label} · ${agent.picture.kind}`, ...[44, 28, 20].map((size) => av({ picture: agent.picture, size, label: agent.label, seed: agent.profile })))),
        specimen('Sizes', ...sizes.map((size) => av({ picture: TEAM[1].picture, size, label: `Desk ${size} px` }))),
        specimen('Interactive', kit.agentAvatar({ picture: TEAM[0].picture, size: 32, label: 'Bumble', interactive: true }).el, kit.agentAvatar({ picture: TEAM[2].picture, size: 32, label: 'Juniper', interactive: true, open: true }).el),
      ],
    });
    const stateRow = (size) => specimen(`${size} px`, ...['idle', 'working', 'new', 'waiting', 'opening', 'unavailable'].map((state) => {
      const handle = kit.agentAvatar({ picture: TEAM[0].picture, size, label: `Bumble (${state})`, state });
      return h('span', { class: 'hs-gallery-state', title: state }, handle.el, h('span', { class: 'hs-gallery-state-label', text: state }));
    }), h('span', { class: 'hs-gallery-state' }, kit.agentAvatar({ picture: TEAM[1].picture, size, label: 'Desk (open)', open: true }).el, h('span', { class: 'hs-gallery-state-label', text: 'open' })));
    const states = kit.insetGroup({ title: 'Avatar states', footer: 'Every state is also said in words in the accessible name. The ring pauses while the window is hidden; reduced motion shows a still ring and a dot.', rows: [stateRow(44), stateRow(28), stateRow(20)] });
    const hues = kit.insetGroup({
      title: 'Monogram hues and marks',
      rows: [
        specimen('Twelve hues', ...kit.AVATAR_HUES.map((hue) => av({ picture: { kind: 'monogram', hue: hue.id, initials: hue.name.slice(0, 2) }, size: 32, label: hue.name }))),
        specimen('Sixteen marks', ...MARKS.map((mark, index) => av({ picture: { kind: 'monogram', hue: kit.AVATAR_HUES[index % 12].id, mark }, size: 32, label: mark }))),
      ],
    });
    const stackOf = (n) => TEAM.concat(TEAM).slice(0, n).map((agent) => ({ picture: agent.picture, label: agent.label, seed: agent.profile }));
    const groups = kit.insetGroup({
      title: 'Stacks and room tiles',
      footer: 'A room is a rounded square so it never reads as an agent: its own picture, else a mosaic of the first four members.',
      rows: [
        specimen('Avatar stacks', kit.avatarStack({ pictures: stackOf(2), size: 24 }).el, kit.avatarStack({ pictures: stackOf(4), size: 24 }).el, kit.avatarStack({ pictures: stackOf(7), size: 24 }).el, kit.avatarStack({ pictures: stackOf(5), size: 20, max: 3 }).el),
        ...[44, 24, 20].map((size) => specimen(`Room tiles at ${size} px`, ...[0, 1, 2, 3, 4].map((n) => kit.roomTile({ members: stackOf(n), size, label: `Room with ${n}` }).el), kit.roomTile({ picture: { src: SAMPLE_IMAGE }, size, label: 'Room picture' }).el)),
      ],
    });
    const paletteSections = () => [
      { id: 'agents', title: 'Agents', items: TEAM.map((agent) => ({ id: agent.profile, title: agent.label, subtitle: agent.description, meta: agent.meta, keywords: [agent.profile], leading: kit.agentAvatar({ picture: agent.picture, size: 24, label: agent.label, seed: agent.profile, state: agent.meta === 'Working' ? 'working' : (agent.meta === 'New reply' ? 'new' : 'idle') }) })) },
      { id: 'rooms', title: 'Rooms', items: [{ id: 'room-launch', title: 'Launch room', subtitle: 'Bumble, Desk, Juniper, Atlas', leading: kit.roomTile({ members: stackOf(4), size: 24, label: 'Launch room' }) }] },
      { id: 'more', title: 'More', pinned: true, items: [{ id: 'new-room', title: 'New room…', meta: '⌥⌘N', leading: 'plus' }, { id: 'new-agent', title: 'New agent…', leading: 'plus' }, { id: 'manage', title: 'Manage agents', leading: 'agents' }] },
    ];
    const lastPick = h('span', { class: 'hs-gallery-note-inline', text: 'Nothing picked yet' });
    const notePick = (item, { modifier }) => { lastPick.textContent = `Picked ${item.id}${modifier ? ` with ${modifier}` : ''}`; };
    let floating = null;
    const openFloating = (loading = false) => {
      floating?.dispose();
      floating = kit.palette({ title: 'Go to an agent or room', placeholder: 'Go to an agent or room', sections: paletteSections(), onPick: notePick, mode: 'float',
        hints: [{ keys: '⏎', label: 'Open' }, { keys: '⌘⏎', label: 'New chat' }, { keys: '⌥⏎', label: 'Customise' }, { keys: 'esc', label: 'Close' }] });
      floating.setLoading(loading);
      floating.open();
      if (loading) setTimeout(() => floating?.setLoading(false), 1200);
      teamApi.palette = floating;
      return floating;
    };
    const slashField = kit.textInput({ placeholder: 'Type / to filter commands (attached palette)', multiline: false });
    const slashInput = slashField.el?.matches?.('input, textarea') ? slashField.el : slashField.el?.querySelector?.('input, textarea');
    let attached = null;
    if (slashInput) {
      attached = kit.palette({ title: 'Commands', mode: 'attached', anchor: slashInput, tabCompletes: true, maxRows: 6,
        sections: [
          { id: 'run', title: 'Run', items: [{ id: 'steer', title: '/steer', subtitle: 'Guide the reply while it runs', leading: 'steer' }, { id: 'queue', title: '/queue', subtitle: 'Send after this reply', leading: 'queue' }] },
          { id: 'chat', title: 'Chat', items: [{ id: 'retry', title: '/retry', subtitle: 'Send your last message again', leading: 'refresh' }, { id: 'compact', title: '/compact', subtitle: 'Make room in the context', leading: 'archive' }] },
          { id: 'skills', title: 'Bumble’s skills', items: [{ id: 'recipe', title: '/recipe-planner', subtitle: 'Plans meals from what’s in the cupboard\u202E (catalog text is cleaned)', leading: 'skills' }] },
        ],
        hints: [{ keys: '⏎', label: 'Run' }, { keys: '⇥', label: 'Complete' }, { keys: 'esc', label: 'Close' }],
        emptyText: (q) => `No command matches “${q}”.`,
        onPick: (item, info) => { notePick(item, info); slashInput.value = ''; } });
      slashInput.setAttribute('aria-controls', attached.listId);
      slashInput.setAttribute('aria-autocomplete', 'list');
      slashInput.addEventListener('input', () => {
        const value = slashInput.value;
        if (value.startsWith('/')) { attached.setQuery(value.slice(1)); attached.open(); } else attached.close('typed');
      });
      slashInput.addEventListener('keydown', (event) => { attached.handleKey(event); });
      teamApi.attached = attached;
    }
    const paletteGroup = kit.insetGroup({
      title: 'Palette',
      footer: '↑/↓ move, ⏎ picks (⌘ and ⌥ add a modifier), Esc closes and returns focus. Nothing runs on hover. A pinned section (More) stays whatever you type.',
      rows: [
        specimen('Floating', kit.button({ label: 'Open switcher…', icon: 'search', onClick: () => openFloating(false) }).el, kit.button({ label: 'Loading…', onClick: () => openFloating(true) }).el, lastPick),
        kit.row({ title: 'Attached', subtitle: 'Above its field, filtered by what you type after “/”', accessory: h('div', { class: 'hs-gallery-specimen is-wide' }, slashField.el || slashField) }),
      ],
    });
    const popAnchor = kit.button({ label: 'Popover…', icon: 'info' });
    const edgeAnchor = kit.button({ label: 'At the edge…' });
    const openPop = (anchorEl, placement) => {
      const name = kit.textInput({ value: 'Launch room' });
      let pop = null;
      pop = kit.popover({ anchor: anchorEl, placement, width: 280, label: 'Rename room',
        content: h('div', { class: 'hs-gallery-pop' }, h('strong', { text: 'Rename room' }), name.el || name,
          h('div', { class: 'hs-gallery-insp-actions' }, kit.button({ label: 'Cancel', onClick: () => pop.close('cancel') }).el, kit.button({ label: 'Save', kind: 'primary', onClick: () => pop.close('save') }).el)) });
      teamApi.popover = pop;
    };
    popAnchor.el.addEventListener('click', () => openPop(popAnchor.el, 'bottom'));
    edgeAnchor.el.addEventListener('click', () => openPop(edgeAnchor.el, 'right'));
    const modelItems = [
      { id: 'h-auto', title: 'Hermes picks', header: true },
      { id: 'fast', title: 'Fast', subtitle: 'gpt-mini · quick answers', checked: true },
      { id: 'deep', title: 'Deep thinker', subtitle: 'claude-large · effort high' },
      { id: 'local', title: 'On this Mac', subtitle: 'llama-3.1-8b · offline', enabled: false, disabledReason: 'Local models are off' },
    ];
    const controls = kit.insetGroup({
      title: 'Popover, split buttons, menus with subtitles',
      rows: [
        specimen('Popover', popAnchor.el, edgeAnchor.el),
        specimen('Split buttons', kit.splitButton({ label: 'New chat', icon: 'compose', onClick: () => kit.toast({ kind: 'info', title: 'New chat (sample)' }), menu: [{ id: 'bumble', title: 'With Bumble', subtitle: 'Household helper' }, { id: 'desk', title: 'With Desk', subtitle: 'Notes and lists' }, { separator: true }, { id: 'other', title: 'Other agent…' }] }).el,
          kit.splitButton({ label: 'Send', kind: 'primary', icon: 'send', menu: [{ id: 'queue', title: 'Send after this reply' }, { id: 'steer', title: 'Steer the reply' }] }).el,
          kit.splitButton({ label: 'Export', disabled: true, disabledReason: 'Read-only test: changes are turned off.', menu: [{ id: 'md', title: 'Markdown' }] }).el),
        specimen('Pop-up with subtitles', kit.popup({ label: 'Model', items: modelItems, value: 'fast', icon: 'cpu', countsAsFilter: false }).el, kit.button({ label: 'Menu with subtitles…', onClick: (event) => kit.showMenu(modelItems, event.currentTarget) }).el),
      ],
    });
    const meters = kit.insetGroup({
      title: 'Meters',
      rows: [
        specimen('Context', kit.meter({ value: 24, max: 100, label: 'Context used', showValue: true }).el, kit.meter({ value: 78, max: 100, label: 'Context used', showValue: true }).el, kit.meter({ value: 96, max: 100, label: 'Context used', showValue: true }).el),
        specimen('Custom tones', kit.meter({ value: 3, max: 10, tones: { warn: 2, danger: 8 }, label: 'Retries' }).el, kit.meter({ value: 0, max: 0, label: 'Empty' }).el),
      ],
    });
    const tiles = h('div', { class: 'hs-gallery-tiles' },
      kit.attachmentTile({ kind: 'image', name: 'garden-plan.png', size: 482_113, thumb: SAMPLE_IMAGE, capsules: ['Photo details removed'], onRemove: (t) => t.remove(), onOpen: () => kit.toast({ kind: 'info', title: 'Open (sample)' }) }).el,
      kit.attachmentTile({ kind: 'file', name: 'quarterly-report-final-version-2026.pdf', size: 2_400_000, onRemove: (t) => t.remove() }).el,
      kit.attachmentTile({ kind: 'capture', name: 'Screen capture 10:42', size: 1_100_000, capsules: [{ text: 'Capiz hidden', tone: 'ok' }], onRemove: (t) => t.remove() }).el,
      kit.attachmentTile({ kind: 'link', name: 'example.com/forecast', size: 'Link', onRemove: (t) => t.remove() }).el,
      kit.attachmentTile({ kind: 'file', name: 'archive.dmg', size: 812_000_000, error: 'Too large to send (limit 25 MB)', onRemove: (t) => t.remove() }).el);
    const swatchItems = kit.AVATAR_HUES.map((hue) => ({ id: hue.id, label: hue.name, a: hue.top, b: hue.bottom }));
    const pickedHue = h('span', { class: 'hs-gallery-note-inline', text: 'Automatic' });
    const pickedMark = h('span', { class: 'hs-gallery-note-inline', text: 'Initials' });
    const sw = kit.swatches({ items: swatchItems, value: 'auto', auto: { resolved: 'teal' }, columns: 7, label: 'Colour', onChange: (id) => { pickedHue.textContent = id; } });
    const gp = kit.glyphPicker({ items: [{ id: 'initials', label: 'Initials', text: 'Bu' }, ...MARKS.map((mark) => ({ id: mark, label: mark[0].toUpperCase() + mark.slice(1), glyph: `mark:${mark}` }))], value: 'initials', columns: 9, label: 'Mark', onChange: (id) => { pickedMark.textContent = id; } });
    const swDisabled = kit.swatches({ items: swatchItems.slice(0, 5), value: 'teal', label: 'Colour (disabled)' });
    swDisabled.setDisabled(true, 'Read-only test: changes are turned off.');
    teamApi.swatches = sw;
    teamApi.glyphs = gp;
    const pickers = kit.insetGroup({
      title: 'Swatches and glyph picker',
      footer: 'Radio groups: one Tab stop, arrow keys move in two dimensions and choose.',
      rows: [
        kit.row({ title: 'Colour', subtitle: 'Automatic shows what it resolves to', accessory: h('div', { class: 'hs-gallery-specimen is-wide' }, sw.el, pickedHue) }),
        kit.row({ title: 'Mark', accessory: h('div', { class: 'hs-gallery-specimen is-wide' }, gp.el, pickedMark) }),
        kit.row({ title: 'Disabled', accessory: h('div', { class: 'hs-gallery-specimen is-wide' }, swDisabled.el) }),
      ],
    });
    const dirtyList = h('span', { class: 'hs-gallery-note-inline', text: 'No unsaved changes' });
    const showDirty = () => {
      const items = globalThis.__hsStudio?.dirty?.list?.() || [];
      dirtyList.textContent = items.length ? items.map((item) => `${item.where ? `${item.where}: ` : ''}${item.label}`).join(' · ') : 'No unsaved changes';
    };
    globalThis.addEventListener?.('hs:dirty-changed', showDirty);
    const dirtyGroup = kit.insetGroup({
      title: 'Unsaved changes',
      footer: 'An editor sheet given isDirty joins the list while open; ⌘Q and closing the window ask first (native alert).',
      rows: [specimen('Editor sheet', kit.button({ label: 'Edit routine…', onClick: () => openDirtySheet() }).el, dirtyList)],
    });
    return [states.el, pictures.el, hues.el, groups.el, paletteGroup.el, controls.el, meters.el,
      h('div', { class: 'hs-gallery-caption', text: 'Attachment tiles' }), tiles, pickers.el, dirtyGroup.el];
  }

  function openDirtySheet() {
    const field = kit.textInput({ value: teamState.dirtyBase });
    const input = field.el?.matches?.('input, textarea') ? field.el : field.el?.querySelector?.('input, textarea');
    const handle = kit.sheet({
      title: 'Edit routine',
      subtitle: 'Typing makes this sheet count as unsaved.',
      body: kit.h('div', { class: 'hs-k-form' }, kit.field({ label: 'Name', control: field }).el),
      actions: [{ id: 'cancel', label: 'Cancel', kind: 'cancel' }, { id: 'save', label: 'Save', kind: 'primary' }],
      isDirty: () => Boolean(input) && input.value !== teamState.dirtyBase,
      dirtyLabel: 'Morning briefing',
      dirtyWhere: 'Routines',
      onAction: (id) => { if (id === 'save' && input) teamState.dirtyBase = input.value; return true; },
    });
    teamApi.sheet = handle;
    return handle;
  }

  const teamApi = {};
  const builders = { controls: buildControls, lists: buildLists, feedback: buildFeedback, forms: buildForms, team: buildTeam };

  function show(id) {
    tab = builders[id] ? id : page.defaultTab;
    frame.setTab(tab);
    for (const [key, pane] of panes) pane.hidden = key !== tab;
    if (!panes.has(tab)) {
      const pane = h('div', { class: 'hs-k-tabpane hs-gallery', dataset: { tab } }, ...builders[tab]());
      panes.set(tab, pane);
      frame.body.append(pane);
    }
    const pane = panes.get(tab);
    pane.hidden = false;
    pane.classList.remove('is-entering');
    void pane.offsetWidth;
    pane.classList.add('is-entering');
    if (tab !== 'lists' && inspector.isOpen()) inspector.close();
  }

  return {
    show({ tab: next, params = {} } = {}) {
      show(next || tab);
      if (params.inspect && tab === 'lists') {
        const card = frame.body.querySelector('.hs-k-card[data-id="c1"]');
        card?.click();
      }
      if (params.sheet === 'edit') openSheet();
      if (params.sheet === 'dirty' && tab === 'team') openDirtySheet();
    },
    hide() {},
    async refresh() { frame.setFreshness('updating'); await sleep(400); frame.setFreshness(new Date()); },
    ready: Promise.resolve(),
    debugState: () => ({ profile: ctx.scope.get(), tab, loaded: true, counts: { ...counts, panes: panes.size }, selected: null, errors: [], readOnlySkipped: [], search: searchText,
      team: { palette: teamApi.palette?.isOpen?.() ?? false, active: teamApi.palette?.active?.()?.id ?? null, attached: teamApi.attached?.isOpen?.() ?? false, attachedActive: teamApi.attached?.active?.()?.id ?? null, swatch: teamApi.swatches?.value ?? null, glyph: teamApi.glyphs?.value ?? null, popover: teamApi.popover?.isOpen?.() ?? false } }),
    unmount() { frame.dispose(); root.replaceChildren(); },
  };
}
