// Capiz › Agents › Abilities (DESIGN §2.4, §6.9): what the agent can use, as summaries with links to the
// pages that own the switches (Skills, Tools, Connections › MCP servers / Apps / Chat apps). No duplicate switch lists.

import { isAbort } from '../../api.mjs';
import * as logic from './logic.mjs';

const KEYS = ['skills', 'toolsets', 'mcp', 'describe'];
const NAMES_SHOWN = 8;

export function createAbilities(env) {
  const { ctx, t, data, name } = env;
  const { kit, fmt } = ctx;
  const h = kit.h;
  const el = h('div', { class: 'hs-ag-view hs-ag-abilities' }, kit.skeleton({ kind: 'group', count: 3 }));
  let results = null;

  const value = (key) => (results?.[key] && 'value' in results[key] ? results[key].value : undefined);

  function chips(list, more) {
    const node = h('div', { class: 'hs-ag-chips' }, ...list.map((label) => h('span', { class: 'hs-ag-chip', text: label })));
    if (more > 0) node.append(h('span', { class: 'hs-ag-chip is-more', text: t('andMore', { count: more }) }));
    return node;
  }

  function openButton(label, page, tab) {
    return kit.button({ label, kind: 'plain', size: 'small', onClick: () => env.openPage(page, name, tab ? { tab } : {}) });
  }

  function group(title, rows, footer) {
    return kit.insetGroup({ title, rows, footer }).el;
  }

  function skillsGroup() {
    const skills = value('skills');
    const describe = value('describe');
    const list = Array.isArray(skills) ? skills : (Array.isArray(skills?.skills) ? skills.skills : null);
    const sc = list ? logic.skillCounts(list) : (describe ? logic.describedSkillCounts(describe) : null);
    const off = list ? list.filter((row) => row && row.name && row.enabled === false && row.name !== 'hermes-agent').map((row) => String(row.name))
      : (describe?.skills || []).filter((row) => row.enabled === false).map((row) => row.name);
    const rows = [kit.row({
      id: 'ab-skills', leading: 'skills', title: sc ? t('countOfOn', { on: fmt.num(sc.on), total: fmt.num(sc.total) }) : t('couldNotRead'),
      subtitle: off.length ? t('skillsOffList', { names: fmt.list(off.slice(0, 4)) + (off.length > 4 ? '…' : '') }) : (sc ? t('allOn') : ''),
      accessory: openButton(t('openSkills'), 'skills'),
    })];
    return group(t('tileSkills'), rows, t('skillsFooter'));
  }

  function toolsGroup() {
    const toolsets = value('toolsets');
    const tc = toolsets !== undefined ? logic.toolCounts(toolsets) : null;
    const on = toolsets !== undefined ? logic.enabledToolNames(toolsets) : logic.enabledToolNames(value('describe')?.toolsets);
    const setup = on.filter((row) => row.configured === false).map((row) => row.label);
    const rows = [kit.row({
      id: 'ab-tools', leading: 'tools', title: tc ? t('countOfReady', { ready: fmt.num(tc.ready), total: fmt.num(tc.total) }) : t('couldNotRead'),
      subtitle: setup.length ? t('toolsNeedSetupList', { names: fmt.list(setup.slice(0, 3)) }) : '',
      accessory: openButton(t('openTools'), 'tools'),
    })];
    if (on.length) {
      const ready = on.filter((row) => row.configured !== false).map((row) => row.label);
      rows.push(h('div', { class: 'hs-ag-row-block' }, chips(ready.slice(0, NAMES_SHOWN), ready.length - NAMES_SHOWN)));
    }
    return group(t('tileTools'), rows, t('toolsFooter'));
  }

  function mcpGroup() {
    const servers = logic.mcpServers(value('mcp')) || (value('describe')?.mcp_servers || null);
    const rows = [];
    if (!servers) rows.push(kit.row({ id: 'ab-mcp', leading: 'server', title: t('couldNotRead'), accessory: openButton(t('openMcp'), 'connections', 'mcp') }));
    else if (!servers.length) rows.push(kit.row({ id: 'ab-mcp', leading: 'server', title: t('noMcp'), subtitle: t('noMcpText'), accessory: openButton(t('openMcp'), 'connections', 'mcp') }));
    else {
      for (const server of servers.slice(0, NAMES_SHOWN)) {
        rows.push(kit.row({ id: `ab-mcp-${server.name}`, leading: 'server', title: server.name, accessory: kit.badge({ text: server.enabled !== false ? t('onWord') : t('offWord'), tone: server.enabled !== false ? 'ok' : 'neutral' }) }));
      }
      rows.push(h('div', { class: 'hs-ag-row-block is-end' }, openButton(t('openMcp'), 'connections', 'mcp').el));
    }
    return group(t('tileMcp'), rows, t('mcpFooter'));
  }

  function connectGroup() {
    const rows = [
      kit.row({ id: 'ab-apps', leading: 'plug', title: t('appsTitle'), subtitle: t('appsText'), accessory: openButton(t('openApps'), 'connections', 'apps') }),
      kit.row({ id: 'ab-chat-apps', leading: 'message', title: t('chatAppsTitle'), subtitle: t('chatAppsText'), accessory: openButton(t('openChatApps'), 'connections', 'messaging') }),
    ];
    return group(t('connectTitle'), rows, '');
  }

  function render() {
    if (!results) return;
    el.replaceChildren(h('div', { class: 'hs-ag-stack' }, skillsGroup(), toolsGroup(), mcpGroup(), connectGroup()));
  }

  return {
    el,
    async load({ force = false } = {}) {
      const row = env.rowOf(name);
      if (row && row.status === 'starting' && !row.served) {
        el.replaceChildren(kit.emptyState({ icon: 'agents', title: t('startingTitle', { name }), message: t('startingMessage') }));
        return;
      }
      results = await data.many(name, KEYS, { force });
      render();
    },
    debug() {
      return { loaded: Boolean(results), errors: KEYS.filter((key) => results?.[key]?.error && !isAbort(results[key].error)) };
    },
  };
}
