// f0fix UX-1 / UX-7: the router core calls beforeLeave (the shell closes open sheets as Cancel) before every page change,
// never for a tab change on the same page, and keeps the tab the page reports it actually showed.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const { createRouterCore } = await import(new URL('studio/shell.mjs', WEB).href);

function harness({ shownTab = (tab) => tab, error = null } = {}) {
  const log = [];
  const core = createRouterCore({
    openPage: async (id, { tab }) => { log.push(`open:${id}:${tab ?? ''}`); return { ready: true, tab: shownTab(tab, id), ...(error ? { error } : {}) }; },
    leavePage: (id) => log.push(`leave:${id}`),
    showChat: () => log.push('chat'),
    hideChat: () => log.push('hideChat'),
    beforeLeave: (from, to) => log.push(`before:${from}>${to}`),
  });
  return { core, log };
}

test('beforeLeave runs before every page change, first', async () => {
  const { core, log } = harness();
  await core.go('skills');
  await core.go('memory');
  await core.go('chat');
  assert.deepEqual(log, ['before:chat>skills', 'hideChat', 'open:skills:', 'before:skills>memory', 'leave:skills', 'open:memory:',
    'before:memory>chat', 'leave:memory', 'chat']);
});

test('a tab change on the same page does not dismiss sheets', async () => {
  const { core, log } = harness();
  await core.go('skills', { tab: 'installed' });
  log.length = 0;
  await core.go('skills', { tab: 'hub' });
  assert.deepEqual(log, ['open:skills:hub']);
});

test('the tab the page actually showed (and its error) is what current() reports', async () => {
  const { core } = harness({ shownTab: (tab) => (tab === 'states' ? 'controls' : tab), error: 'unknown_tab' });
  const result = await core.go('_kit', { tab: 'states' });
  assert.equal(result.tab, 'controls');
  assert.equal(result.error, 'unknown_tab');
  assert.equal(core.current().tab, 'controls');
});

test('going to chat from chat calls nothing', async () => {
  const { core, log } = harness();
  await core.go('chat');
  assert.deepEqual(log, []);
});
