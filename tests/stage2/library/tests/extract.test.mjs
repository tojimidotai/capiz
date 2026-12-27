// P-library: extractor tests (node --test). Fixture transcripts are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractChat, extractFromText, extractFromToolResult, scanPaths, normalizeLocalPath, normalizeUrl, classifyPath, rowText,
  MAX_ITEMS_PER_CHAT, hostOf,
} from '../../../../Capiz/Web/studio/pages/library/extract.mjs';

const HOME = '/Users/sam/My project/home';
let ts = 1_797_000_000;
const row = (role, content, extra = {}) => ({ id: ts, role, content, timestamp: (ts += 30), ...extra });
const values = (items) => items.map((item) => `${item.k} ${item.v}`);

test('assistant text: Markdown images, links, MEDIA lines, bare links and paths', () => {
  const text = [
    `Here is the sketch: ${HOME}/images/kitchen v1.png`,
    '![Galley example](https://ideas.example.invalid/k/galley.png)',
    `![Version 2](file://${encodeURI(`${HOME}/images/kitchen-v2.png`)})`,
    'More: [Planning basics](https://ideas.example.invalid/k/planning) and https://birds.example.invalid/robin.',
    `MEDIA:${HOME}/screenshots/robin.png`,
    'The old chart (~/Desktop/old chart.png) is gone.',
    'I also put the numbers in ~/Documents/q3-spending.csv so you can sort them later today.',
    'Added ~/Documents/q3-summary.md (one page, a heading each).',
  ].join('\n\n');
  const items = extractFromText(text);
  assert.deepEqual(values(items), [
    'link https://ideas.example.invalid/k/galley.png',
    `image ${HOME}/images/kitchen-v2.png`,
    'link https://ideas.example.invalid/k/planning',
    `image ${HOME}/screenshots/robin.png`,
    'link https://birds.example.invalid/robin',
    `image ${HOME}/images/kitchen v1.png`,
    'image ~/Desktop/old chart.png',
    'file ~/Documents/q3-spending.csv',
    'file ~/Documents/q3-summary.md',
  ]);
  assert.equal(items[0].ri, 1, 'a remote Markdown image is a link marked as an image');
  assert.equal(items[0].l, 'Galley example');
  assert.equal(items[1].l, 'Version 2');
  assert.equal(items[2].l, 'Planning basics');
});

test('paths: prose, URLs, fractions and unknown extensions are not paths', () => {
  assert.deepEqual(scanPaths('see https://x.invalid/a/b.png and 1/2.png and and/or.pdf'), []);
  assert.deepEqual(scanPaths('no extension: /usr/local/bin/tool and ~/Projects'), []);
  assert.deepEqual(scanPaths('two: ~/a.txt and ~/b folder/c.pdf.'), ['~/a.txt', '~/b folder/c.pdf']);
  assert.deepEqual(scanPaths('C:\\Users\\sam\\report.docx is ready'), ['C:\\Users\\sam\\report.docx']);
  assert.equal(normalizeLocalPath('`/tmp/a b.csv`'), '/tmp/a b.csv');
  assert.equal(normalizeLocalPath('file:///Users/sam/My%20Docs/x.pdf'), '/Users/sam/My Docs/x.pdf');
  assert.equal(normalizeLocalPath('relative/x.pdf'), '');
  assert.equal(normalizeUrl('https://a.invalid/x)'), 'https://a.invalid/x');
  assert.equal(normalizeUrl('https://a.invalid/wiki/A_(b)'), 'https://a.invalid/wiki/A_(b)');
  assert.equal(normalizeUrl('https://user:pw@a.invalid/'), '', 'credentials in a link are never kept');
  assert.equal(normalizeUrl('javascript:alert(1)'), '');
  assert.equal(hostOf('https://www.shop.example.invalid/x'), 'shop.example.invalid');
});

test('sensitive files are never items', () => {
  assert.equal(classifyPath('/Users/sam/.hermes/.env'), null);
  assert.equal(classifyPath('/Users/sam/.hermes/auth.json'), null);
  assert.equal(classifyPath('/Users/sam/.ssh/notes.txt'), null);
  assert.equal(classifyPath('/Users/sam/server.pem'), null);
  assert.equal(classifyPath('/Users/sam/report.pdf').kind, 'file');
  assert.equal(classifyPath('/Users/sam/plan.svg').kind, 'image');
});

test('tool results: output keys, maker tools, reader tools', () => {
  const generated = extractFromToolResult(JSON.stringify({ success: true, saved_to: `${HOME}/images/a.png`, width: 160 }), 'image_generate');
  assert.deepEqual(values(generated), [`image ${HOME}/images/a.png`]);
  const nested = extractFromToolResult(JSON.stringify({ result: { outputFiles: ['~/out/one.csv', '~/out/two.json'], note: '~/ignored.txt' } }), 'custom_tool');
  assert.deepEqual(values(nested), ['file ~/out/one.csv', 'file ~/out/two.json'], 'camelCase output keys count; other keys do not');
  const maker = extractFromToolResult(JSON.stringify({ ok: true, path: '~/Documents/report.pdf' }), 'write_file');
  assert.deepEqual(values(maker), ['file ~/Documents/report.pdf'], 'a maker tool’s plain path key counts');
  const readerJson = extractFromToolResult(JSON.stringify({ path: '~/Documents/notes.md', content: 'see ~/x.pdf' }), 'read_file');
  assert.deepEqual(values(readerJson), [], 'a reader tool’s path is what it read');
  const remote = extractFromToolResult(JSON.stringify({ image_url: 'https://cdn.example.invalid/gen/1.png' }), 'image_generate');
  assert.deepEqual(values(remote), ['link https://cdn.example.invalid/gen/1.png']);
  assert.equal(remote[0].ri, 1);
  const text = extractFromToolResult(`Screenshot saved to ${HOME}/screenshots/s.png\n[image]`, 'browser_screenshot');
  assert.deepEqual(values(text), [`image ${HOME}/screenshots/s.png`]);
  const terminal = extractFromToolResult('total 3\n-rw-r--r-- 1 sam staff 10 /Users/sam/a.pdf\nhttps://x.invalid/', 'terminal');
  assert.deepEqual(values(terminal), [], 'terminal output is not scanned');
  const textLinks = extractFromToolResult('Done, see https://x.invalid/page', 'browser_screenshot');
  assert.deepEqual(values(textLinks), [], 'links in tool text are not items');
});

test('extractChat: user rows and compaction summaries are skipped, tool names come from tool_calls, dedup in a chat', () => {
  const rows = [
    row('user', `Please draw it. My photo: ${HOME}/images/mine.png https://user.invalid/`),
    row('assistant', '', { tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'image_generate', arguments: '{}' } }] }),
    row('tool', JSON.stringify({ saved_to: `${HOME}/images/v1.png` }), { tool_call_id: 'call_1' }),
    row('assistant', `Saved it to ${HOME}/images/v1.png\n\n![Kitchen, first try](${HOME}/images/v1.png)`),
    row('assistant', `[Context summary] earlier: ${HOME}/images/old.png`, { display_kind: 'compaction' }),
    row('assistant', [{ type: 'text', text: 'Parts: ~/Documents/a.pdf' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }]),
    row('tool', 'Wrote ~/Documents/b.csv', { tool_name: 'export_table' }),
  ];
  const { items, partial } = extractChat(rows);
  assert.equal(partial, false);
  assert.deepEqual(values(items), [`image ${HOME}/images/v1.png`, 'file ~/Documents/a.pdf', 'file ~/Documents/b.csv']);
  assert.equal(items[0].tn, 'image_generate');
  assert.equal(items[0].l, 'Kitchen, first try', 'a later Markdown label replaces the bare file name');
  assert.equal(items[0].t, rows[2].timestamp * 1000, 'first mention time, in ms');
  assert.equal(items[2].tn, 'export_table');
  assert.equal(rowText(rows[5]), 'Parts: ~/Documents/a.pdf');
});

test('extractChat: at most 400 items per chat, then partial', () => {
  const rows = [];
  for (let i = 0; i < 450; i += 1) rows.push(row('assistant', `Picture ${i}: ${HOME}/images/batch/p-${String(i).padStart(4, '0')}.png`));
  const { items, partial } = extractChat(rows);
  assert.equal(items.length, MAX_ITEMS_PER_CHAT);
  assert.equal(partial, true);
  const again = extractChat(rows.slice(0, 10));
  assert.equal(again.items.length, 10);
  assert.equal(again.partial, false);
});

test('extractChat: mock fixture shapes (inline_images=false, tool name in `name`, MEDIA + tool text dedup)', () => {
  const rows = [
    row('user', 'What bird is this?\n[image]'),
    row('assistant', 'A robin.\nMore about it: https://birds.example.invalid/species/european-robin'),
    row('assistant', '', { tool_calls: [{ id: 'c', type: 'function', function: { name: 'browser_screenshot', arguments: '{}' } }] }),
    row('tool', `Screenshot saved to ${HOME}/screenshots/robin.png\n[image]`, { name: 'browser_screenshot', tool_call_id: 'c' }),
    row('assistant', `Here it is.\n\nMEDIA:${HOME}/screenshots/robin.png\n\nDone.`),
  ];
  assert.deepEqual(values(extractChat(rows).items), [
    'link https://birds.example.invalid/species/european-robin',
    `image ${HOME}/screenshots/robin.png`,
  ]);
});
