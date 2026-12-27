// Capiz › All pages: English defaults, keys 'studio.pages.<name>' (BUILD-PLAN §4.6). The names of the pages are not here:
// they come from the sidebar (ctx.panel.pages()), so a page is called the same everywhere. Plurals: {one, other};
// placeholders {name}.

export default {
  title: 'All pages',
  subtitle: 'Everything you can do and set up with Hermes',

  // The switch, and what the sidebar shows now
  showAll: 'Show all pages in the sidebar',
  nowAll: {
    one: 'All {total} pages are in the sidebar now. Switched off, it shows only the {count} page with a pin.',
    other: 'All {total} pages are in the sidebar now. Switched off, it shows only the {count} pages with a pin.',
  },
  nowAllNoPins: 'All {total} pages are in the sidebar now. Switched off, it shows none of them.',
  nowPins: {
    one: 'The sidebar shows the {count} page with a pin. Click a pin to add or remove a page.',
    other: 'The sidebar shows the {count} pages with a pin. Click a pin to add or remove a page.',
  },
  nowNoPins: 'The sidebar shows none of them now. Click a pin to add a page.',
  pin: 'Show {name} in the sidebar',
  unpin: 'Remove {name} from the sidebar',
  notSaved: 'The sidebar didn’t change',

  // The two groups
  work: 'Work',
  workHint: 'What you open often',
  setup: 'Set up',
  setupHint: 'What you change now and then',

  // What a page is for, one line for each
  'line-inbox': 'Results of your routines, ready to read',
  'line-routines': 'Things Hermes does by itself at set times',
  'line-agents': 'Who works for you: instructions, model, abilities',
  'line-kanban': 'A board of tasks that agents pick up',
  'line-library': 'Files, pictures and links from your chats',
  'line-connections': 'Mail, calendar, messengers and MCP servers',
  'line-skills': 'Step-by-step know-how your agent follows',
  'line-tools': 'What an agent may use: web, pictures, Terminal',
  'line-memory': 'What Hermes remembers about you, to read and correct',
  'line-market': 'Free add-ons from the Hermes community',
  'line-local-models': 'Models on this Mac that Hermes itself runs',
  'line-system': 'Is Hermes well? Usage, logs, backups',
};
