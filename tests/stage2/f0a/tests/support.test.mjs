// F0a: i18n fallbacks, store limits and the icon registry.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const i18n = await import(new URL('studio/i18n.mjs', WEB).href);
const store = await import(new URL('studio/store.mjs', WEB).href);
const icons = await import(new URL('studio/icons.mjs', WEB).href);
const strings = await import(new URL('studio/strings.mjs', WEB).href);

test('pageStrings falls back to the page defaults, with plurals and placeholders', () => {
  const t = i18n.pageStrings('skills', { title: 'Skills', count: { one: '{count} skill', other: '{count} skills' }, hello: 'Hi {name}' });
  assert.equal(t('title'), 'Skills');
  assert.equal(t('count', { count: 1 }), '1 skill');
  assert.equal(t('count', { count: 75 }), '75 skills');
  assert.equal(t('hello', { name: 'bumble' }), 'Hi bumble');
  assert.equal(t('missing'), 'missing');
});

test('commonStrings, navStrings and shellStrings carry Capiz defaults', () => {
  const c = i18n.commonStrings();
  assert.equal(c('retry'), 'Try again');
  assert.equal(c('activity', { count: 2 }), '2 running');
  assert.equal(c('readOnlyOutbound', { host: 'portal.nousresearch.com' }), 'This view would contact portal.nousresearch.com, so the read-only test leaves it out.');
  assert.equal(i18n.navStrings()('local-models'), 'Models for Hermes');
  assert.equal(i18n.shellStrings()('promptWaiting', { title: 'Morning briefing' }), 'Hermes is waiting for your answer in “Morning briefing”.');
  // No copy uses tracked caps or shouting.
  for (const value of Object.values(strings.default)) {
    const text = typeof value === 'string' ? value : Object.values(value).join(' ');
    assert.ok(!/^[A-Z ]{6,}$/.test(text), text);
  }
});

test('pageStore round-trips values and refuses oversized ones (memory fallback outside the app)', async () => {
  const s = store.pageStore('market');
  assert.equal(await s.get('facets', 'none'), 'none');
  await s.set('facets', { tier: ['official'] });
  assert.deepEqual(await s.get('facets'), { tier: ['official'] });
  await s.remove('facets');
  assert.equal(await s.get('facets', null), null);
  await assert.rejects(s.set('huge', 'x'.repeat(store.STORE_LIMITS.value + 10)), /too large/);
  assert.throws(() => store.pageStore('bad id!'), /Invalid storage id/);
  await store.studioStore.set('nav.layout', { more: ['tools'] });
  assert.deepEqual(await store.studioStore.get('nav.layout'), { more: ['tools'] });
});

test('pageBlob keeps documents inline outside the app', async () => {
  const blob = store.pageBlob('library');
  assert.equal(await blob.read('index'), null);
  await blob.write('index', { items: [1, 2, 3] });
  assert.deepEqual(await blob.read('index'), { items: [1, 2, 3] });
  await blob.remove('index');
  assert.equal(await blob.read('index'), null);
});

test('icons: the DESIGN §5.7 shared set exists and page glyphs need a prefix', () => {
  const required = ['chats', 'inbox', 'code', 'local-chat', 'market', 'connections', 'skills', 'memory', 'routines', 'kanban', 'agents', 'tools', 'library', 'system', 'local-models', 'more',
    'plus', 'search', 'filter', 'sort', 'refresh', 'chevron-right', 'chevron-down', 'close', 'external', 'reveal', 'lock', 'unlock', 'warning', 'info', 'check', 'error', 'clock',
    'play', 'pause', 'stop', 'trash', 'edit', 'copy', 'download', 'upload', 'link', 'image', 'file', 'key', 'shield', 'puzzle', 'puzzle-off', 'person', 'spark', 'star', 'bolt',
    'restart', 'cpu', 'disk', 'gauge', 'bars', 'log', 'archive', 'plug', 'server', 'message', 'folder', 'folder-plus', 'eye', 'slash-circle', 'tray'];
  for (const name of required) assert.ok(icons.hasIcon(name), name);
  const svg = icons.iconSVG('skills', 18);
  assert.match(svg, /^<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"/);
  assert.ok(!/fill="#|stroke="#/.test(Object.values(icons.ICON_NAMES).map((n) => icons.iconInner(n)).join('')), 'no hard-coded colours');
  icons.registerIcons({ 'kanban:lane': '<path d="M2 2h4"/>', nolabel: '<path/>', 'x:bad': '<path onload="x"/>' });
  assert.ok(icons.hasIcon('kanban:lane'));
  assert.ok(!icons.hasIcon('nolabel'));
  assert.ok(!icons.hasIcon('x:bad'));
});
