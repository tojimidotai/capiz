// Capiz › Agents › Overview (DESIGN §6.9): "Who it is", "How it thinks", "What it can use", "Works on its own"
// and "Needs your attention" for one agent. Every "›" opens the matching page with the page scope set to this agent.
// Counts come from the same reads the Skills and Tools pages make (GET /api/skills, /api/tools/toolsets) with their
// count rules copied into logic.mjs, so the numbers match those pages; profiles.describe is the fallback.
// Stage 3 (T2 s3-card; DESIGN-3 §6.10), with the agent card on: "Who it is" starts with the identity row (avatar, shown
// name, description, Customise…); "Folder name" stays as a key-value row; "Description Edit…" goes (the card edits it).

import { isAbort } from '../../api.mjs';
import * as logic from './logic.mjs';

const KEYS = ['describe', 'skills', 'toolsets', 'mcp', 'routines', 'config', 'memory', 'issues', 'soul'];

export function createOverview(env) {
  const { ctx, t, data, name, actions } = env;
  const { kit, fmt } = ctx;
  const h = kit.h;
  const el = h('div', { class: 'hs-ag-view hs-ag-overview' });
  let results = null;
  let loading = null;
  let counts = {};

  el.append(kit.skeleton({ kind: 'group', count: 3 }));

  const value = (key) => (results?.[key] && 'value' in results[key] ? results[key].value : undefined);
  const failed = (key) => Boolean(results?.[key]?.error) && !isAbort(results[key].error);

  function card(title, rows, { wide = false, footer = '' } = {}) {
    const group = kit.insetGroup({ title, rows, footer });
    group.el.classList.add('hs-ag-card');
    if (wide) group.el.classList.add('is-wide');
    return group.el;
  }

  function kv(id, title, meta, { onOpen = null, subtitle = '', leading = null, accessory = null, ariaLabel = '' } = {}) {
    const handle = kit.row({ id, kv: true, leading, title, subtitle, meta, onOpen, accessory: accessory || (onOpen ? 'chevron' : null), ariaLabel });
    return handle;
  }

  function unreadable() {
    return h('span', { class: 'hs-ag-muted', title: t('couldNotRead'), text: '—' });
  }

  function whoCard(row) {
    const describe = value('describe');
    const soul = value('soul');
    const soulText = soul ? logic.soulOf(soul).content : (describe?.soul ?? '');
    const soulMeta = soul || describe ? (soulText.trim() ? t('soulLength', { count: fmt.num(soulText.length) }) : t('soulNone')) : unreadable();
    const description = row.description || describe?.description || '';
    if (env.flags?.agentCard === true) return card(t('cardWho'), [identityRow(row, description), kv('who-name', t('fieldFolderName'), row.name),
      kv('who-soul', t('fieldInstructions'), soulMeta, { onOpen: () => env.go('instructions') }), latestRow(row)]);
    const rows = [kv('who-name', t('fieldName'), row.name)];
    if (row.displayName && row.displayName.toLowerCase() !== row.name.toLowerCase()) rows.push(kv('who-display', t('fieldDisplayName'), row.displayName));
    const edit = kit.button({ label: t('editEllipsis'), kind: 'plain', size: 'small', onClick: () => actions.editDescription(row) });
    kit.disableForReadOnly(edit);
    rows.push(kit.row({
      id: 'who-description', title: t('fieldDescription'),
      subtitle: description ? h('span', { class: 'hs-ag-desc-text', text: description }) : h('span', { class: 'hs-ag-muted', text: t('noDescription') }),
      accessory: edit,
    }));
    rows.push(kv('who-soul', t('fieldInstructions'), soulMeta, { onOpen: () => env.go('instructions') }));
    rows.push(latestRow(row));
    return card(t('cardWho'), rows);
  }

  function latestRow(row) {
    const s = row.lastSession;
    if (s) {
      const when = Number.isFinite(s.lastActive) ? fmt.relTime(s.lastActive) : '';
      return kv('who-last', t('fieldLatestChat'), when ? t('chatWhen', { title: s.title || t('untitledChat'), time: when }) : (s.title || t('untitledChat')),
        { onOpen: () => ctx.app.openSession(s.id, { profile: row.name }) });
    }
    return kv('who-last', t('fieldLatestChat'), h('span', { class: 'hs-ag-muted', text: t('noChatsYet') }));
  }

  /** Stage 3: the identity row: the agent's picture, shown name and description, and Customise… (the agent card). */
  function identityRow(row, description) {
    const picture = env.pictureFor?.(row) || { kind: 'fallback' };
    const shown = kit.cleanText(row.botTitle || row.displayName || row.name, 64) || row.name;
    const avatar = kit.agentAvatar({ picture, size: 32, label: shown, seed: row.name });
    avatar.el.setAttribute('aria-hidden', 'true');
    const customise = kit.button({ label: t('customiseEllipsis'), kind: 'secondary', size: 'small', onClick: () => actions.customise(row) });
    customise.el.setAttribute('aria-label', t('customiseAgent', { name: row.name }));
    if (env.cardOn?.() !== true) customise.setDisabled?.(true, '');
    const handle = kit.row({
      id: 'who-identity',
      leading: avatar.el,
      title: h('span', { class: 'hs-ag-identity-name', text: shown }),
      subtitle: description ? h('span', { class: 'hs-ag-desc-text', text: description }) : h('span', { class: 'hs-ag-muted', text: t('noDescription') }),
      accessory: customise,
      wrap: true,
    });
    handle.el.classList.add('hs-ag-identity');
    return handle;
  }

  function thinksCard(row) {
    const describe = value('describe');
    const model = row.model || describe?.model?.default || '';
    const provider = row.provider || describe?.model?.provider || '';
    // rev-ux-9: the friendly name the composer shows, with the raw id as its tooltip.
    const friendly = ctx.fmt.modelName?.(model) || model;
    const modelMeta = model ? h('span', { title: model, text: provider ? t('modelOnProvider', { model: friendly, provider: logic.providerName(provider) }) : friendly }) : h('span', { class: 'is-warn-text', text: t('noModel') });
    const memory = value('memory');
    const config = value('config');
    let memoryMeta;
    if (memory === undefined && config === undefined) memoryMeta = failed('memory') ? unreadable() : t('loadingShort');
    else {
      const sum = logic.memorySummary(memory, config);
      const providerLabel = logic.memoryProviderName(sum.provider);
      memoryMeta = providerLabel ? (sum.notes ? t('memoryProviderAndNotes', { provider: providerLabel }) : providerLabel) : (sum.notes ? t('memoryNotesOnly') : t('memoryOff'));
    }
    const mode = config ? logic.approvalMode(config) : null;
    const rows = [
      kv('think-model', t('fieldModel'), modelMeta, { onOpen: () => env.go('model') }),
      kv('think-memory', t('fieldMemory'), memoryMeta, { onOpen: () => env.openPage('memory', row.name, {}) }),
      kv('think-approvals', t('fieldApprovals'), mode ? approvalLabel(t, mode) : (failed('config') ? unreadable() : t('loadingShort')), { onOpen: () => env.go('advanced') }),
    ];
    return card(t('cardThinks'), rows);
  }

  function tile(id, label, valueText, sub, onClick) {
    const btn = h('button', { class: 'hs-ag-tile', dataset: { id }, on: { click: onClick }, aria: { label: [label, valueText, sub].filter(Boolean).join(', ') } },
      h('span', { class: 'hs-ag-tile-label', text: label }),
      h('span', { class: 'hs-ag-tile-value', text: valueText }),
      h('span', { class: 'hs-ag-tile-sub', text: sub || ' ' }),
      h('span', { class: 'hs-ag-tile-chev' }, kit.icon('chevron-right', { size: 11 })));
    return btn;
  }

  function useCard(row) {
    const skills = value('skills');
    const describe = value('describe');
    const sc = skills !== undefined ? logic.skillCounts(skills) : (describe ? logic.describedSkillCounts(describe) : null);
    const toolsets = value('toolsets');
    const tc = toolsets !== undefined ? logic.toolCounts(toolsets) : null;
    const servers = logic.mcpServers(value('mcp'));
    const mcpList = servers || (describe ? describe.mcp_servers || [] : null);
    counts = {
      skills: sc ? { on: sc.on, total: sc.total, source: skills !== undefined ? 'skills' : 'describe' } : null,
      tools: tc ? { ready: tc.ready, total: tc.total } : null,
      mcp: mcpList ? mcpList.length : null,
    };
    const tiles = h('div', { class: 'hs-ag-tiles' },
      tile('skills', t('tileSkills'), sc ? (sc.total ? t('countOfOn', { on: fmt.num(sc.on), total: fmt.num(sc.total) }) : t('noneWord')) : '—',
        sc ? (!sc.total ? t('noSkillsYet') : sc.total - sc.on ? t('countOff', { count: sc.total - sc.on }) : t('allOn')) : t('couldNotRead'),
        () => env.openPage('skills', row.name, {})),
      tile('tools', t('tileTools'), tc ? t('countOfReady', { ready: fmt.num(tc.ready), total: fmt.num(tc.total) }) : '—', tc ? (tc.needsSetup ? t('needSetup', { count: tc.needsSetup }) : (tc.total - tc.ready ? t('countOff', { count: tc.total - tc.ready }) : t('readyWord'))) : t('couldNotRead'),
        () => env.openPage('tools', row.name, {})),
      tile('mcp', t('tileMcp'), mcpList ? fmt.num(mcpList.length) : '—', mcpList ? (mcpList.length ? t('mcpOnCount', { count: mcpList.filter((s) => s.enabled !== false).length }) : t('noneYet')) : t('couldNotRead'),
        () => env.openPage('connections', row.name, { tab: 'mcp' })));
    const links = h('div', { class: 'hs-ag-links' },
      kit.button({ label: t('linkApps'), kind: 'plain', size: 'small', icon: 'plug', onClick: () => env.openPage('connections', row.name, { tab: 'apps' }) }).el,
      kit.button({ label: t('linkChatApps'), kind: 'plain', size: 'small', icon: 'message', onClick: () => env.openPage('connections', row.name, { tab: 'messaging' }) }).el);
    const wrap = h('div', { class: 'hs-ag-use' }, tiles, links);
    return card(t('cardUse'), [wrap], { wide: true });
  }

  function ownCard(row) {
    const jobs = value('routines');
    const summary = jobs ? logic.routineSummary(jobs, row.name) : null;
    env.onRoutines?.(row.name, summary);
    let meta;
    let sub = '';
    if (summary) {
      meta = summary.total ? t('routinesCount', { count: summary.total }) : t('noRoutines');
      if (summary.attention) sub = t('routinesAttention', { count: summary.attention });
    } else meta = failed('routines') ? unreadable() : t('loadingShort');
    const rows = [
      kit.row({ id: 'own-routines', kv: true, title: t('fieldRoutines'), subtitle: sub ? h('span', { class: 'is-warn-text', text: sub }) : '', meta, accessory: 'chevron',
        onOpen: () => ctx.router.go('routines', { params: { query: row.name, ...(summary?.attention ? { status: 'attention' } : {}) } }) }),
    ];
    if (row.botChat) {
      const when = Number.isFinite(row.botChat.lastActive) ? fmt.relTime(row.botChat.lastActive) : '';
      rows.push(kv('own-botchat', env.flags?.directChats === true ? t('fieldDirectChat') : t('fieldBotChat'), when || t('openWord'), { onOpen: () => ctx.app.openSession(row.botChat.id, { profile: row.name }) }));
    }
    if (row.workerSession) {
      const when = Number.isFinite(row.workerSession.lastActive) ? fmt.relTime(row.workerSession.lastActive) : '';
      rows.push(kv('own-worker', t('fieldWorker'), t('chatWhen', { title: row.workerSession.title || t('untitledChat'), time: when }), { onOpen: () => ctx.app.openSession(row.workerSession.id, { profile: row.name }) }));
    }
    return card(t('cardOwn'), rows);
  }

  function attentionCard(row) {
    const jobs = value('routines');
    const issues = logic.normaliseIssues(value('issues'));
    const items = logic.attentionItems({ row, routines: jobs ? logic.routineSummary(jobs, row.name) : null, issues, unfinished: env.unfinished() });
    counts.attention = items.length;
    const rows = items.slice(0, 6).map((item, index) => attentionRow(item, index, row));
    if (items.length > 6) rows.push(kit.row({ id: 'att-more', title: t('moreAttention', { count: items.length - 6 }), leading: 'more' }));
    if (!rows.length) rows.push(kit.row({ id: 'att-none', leading: h('span', { class: 'hs-ag-glyph is-ok' }, kit.icon('check', { size: 13 })), title: t('nothingNeeded'), subtitle: t('nothingNeededText') }));
    const node = card(t('cardAttention'), rows);
    node.classList.add('hs-ag-attention');
    return node;
  }

  function glyph(tone, name) {
    return h('span', { class: ['hs-ag-glyph', `is-${tone}`] }, kit.icon(name, { size: 13 }));
  }

  function attentionRow(item, index, row) {
    const id = `att-${index}`;
    const tone = item.severity === 'danger' ? 'danger' : 'warn';
    const lead = glyph(tone, tone === 'danger' ? 'error' : 'warning');
    switch (item.kind) {
      case 'unfinished_delete':
        return kit.row({ id, leading: lead, title: t('attUnfinished'), subtitle: item.message || t('attUnfinishedText') });
      case 'not_running':
        return kit.row({ id, leading: lead, title: t('attStarting'), subtitle: t('attStartingText') });
      case 'no_model':
        return kit.row({ id, leading: lead, title: t('attNoModel'), subtitle: t('attNoModelText'), accessory: 'chevron', onOpen: () => env.go('model') });
      case 'config_error':
      case 'config_warning':
        return kit.row({ id, leading: lead, title: item.kind === 'config_error' ? t('attConfigError', { count: item.count }) : t('attConfigWarning', { count: item.count }), subtitle: item.message, accessory: 'chevron', onOpen: () => env.go('advanced') });
      case 'routine': {
        const job = item.job;
        const title = job.reason === 'failed' ? t('attRoutineFailed', { name: job.name }) : job.reason === 'delivery' ? t('attRoutineDelivery', { name: job.name }) : t('attRoutineOverdue', { name: job.name });
        return kit.row({ id, leading: lead, title, subtitle: job.error || (job.reason === 'overdue' ? t('attRoutineOverdueText') : ''), accessory: 'chevron',
          onOpen: () => ctx.router.go('routines', { params: job.key ? { select: job.key } : { query: row.name } }) });
      }
      default:
        return kit.row({ id, leading: lead, title: String(item.kind) });
    }
  }

  function render() {
    const row = env.rowOf(name);
    if (!row) return;
    if (!results) return;
    if (row.status === 'starting' && !row.served) {
      el.replaceChildren(kit.emptyState({ icon: 'agents', title: t('startingTitle', { name: row.name }), message: t('startingMessage') }), attentionCard(row));
      return;
    }
    el.replaceChildren(h('div', { class: 'hs-ag-cards' }, whoCard(row), thinksCard(row), useCard(row), ownCard(row), attentionCard(row)));
  }

  return {
    el,
    async load({ force = false } = {}) {
      const row = env.rowOf(name);
      if (row && row.status === 'starting' && !row.served) {
        results = {};
        render();
        return;
      }
      const run = (async () => {
        results = await data.many(name, KEYS, { force });
        render();
      })();
      loading = run;
      try { await run; } finally { if (loading === run) loading = null; }
    },
    rowChanged() { render(); },
    debug() {
      const errors = KEYS.filter((key) => failed(key));
      return { loaded: Boolean(results), counts, errors };
    },
    counts: () => counts,
  };
}

/** The approval mode in plain words (shared with the Advanced tab). */
export function approvalLabel(t, mode) {
  if (mode === 'manual') return t('approvalManual');
  if (mode === 'smart') return t('approvalSmart');
  if (mode === 'off') return t('approvalOff');
  return String(mode || '');
}
