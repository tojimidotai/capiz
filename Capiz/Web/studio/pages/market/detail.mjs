// Capiz › Hermes Market: the plugin detail in the inspector (DESIGN §6.1 "Plugin detail"). Everything comes
// from the catalog entry the page already has; the install verdict ("Made for Hermes Desktop") comes from an inspect
// Capiz ran in this session. Primary action: Install / Update / Open in Installed / none (removed).

import { HERMES_VERSION, platformLabel, requiresHermes } from './catalog-model.mjs';
import { pluginTile, tierBadge, openExternal, shortDate, categoryGlyph } from './ui.mjs';

/**
 * opts: { ctx, entry, profile, row (installed row or null), verdict (inspect verdict or null), job (running install or
 * null), onInstall(entry), onUpdate(row, entry), onOpenInstalled(row|entry) }. Returns { el, primary }.
 */
export function catalogDetail({ ctx, entry, profile, row = null, verdict = null, job = null, onInstall, onUpdate, onOpenInstalled }) {
  const { kit, t, fmt } = ctx;
  const h = kit.h;
  const installed = Boolean(entry.installed || row);
  const desktopOnly = verdict?.kind === 'desktop-only';
  const metaLine = [t(`tier_${entry.tier || 'community'}`), entry.removed ? '' : t(`category_${entry.category || 'uncategorized'}`), entry.version ? t('cardVersion', { version: entry.version }) : '']
    .filter(Boolean).join(' · ');
  const sourceLine = [entry.maintainer, entry.repoLabel && entry.shaShort ? `${entry.repoLabel} @ ${entry.shaShort}` : entry.repoLabel].filter(Boolean).join(' · ');
  // Catalog images are 2:1 banners (plugin-catalog README): the banner shows only once the image has decoded, so a
  // failed, offline or read-only load leaves no empty block (the head tile keeps the monogram).
  let banner = null;
  if (entry.image && !ctx.api.readOnly) {
    const tile = kit.imageTile({ src: entry.image, name: entry.title, id: `${entry.name}-banner`, size: 96, fit: 'cover', alt: entry.title });
    banner = h('div', { class: 'hs-market-banner', hidden: true }, tile.el);
    const reveal = () => { banner.hidden = tile.state() !== 'loaded'; };
    if (typeof MutationObserver === 'function') new MutationObserver(reveal).observe(tile.el, { attributes: true, attributeFilter: ['data-state'] });
    reveal();
  }

  const head = h('div', { class: 'hs-market-detail-head' },
    pluginTile(ctx, { name: entry.name, title: entry.title, image: entry.image, category: entry.category, size: 48, removed: entry.removed }),
    h('div', { class: 'hs-market-detail-titles' },
      h('strong', { class: 'hs-market-detail-title', text: entry.title }),
      entry.removed ? null : h('p', { class: 'hs-market-detail-meta', text: metaLine }),
      sourceLine ? h('p', { class: 'hs-market-detail-source', text: sourceLine, title: sourceLine }) : null));

  // ---------- actions ----------
  let primary = null;
  if (!entry.removed && !desktopOnly) {
    if (job?.running) {
      primary = kit.button({ label: job.step === 'inspecting' ? t('cardChecking') : t('cardInstalling'), kind: 'primary', busy: true });
    } else if (installed && (entry.updateAvailable || row?.updateAvailable) && row && !row.pinnedSha) {
      primary = kit.button({ label: t('detailUpdate'), kind: 'primary', icon: 'download', onClick: () => onUpdate?.(row, entry) });
      kit.disableForReadOnly(primary);
    } else if (installed) {
      primary = kit.button({ label: t('detailOpenInstalled'), kind: 'secondary', icon: 'chevron-right', onClick: () => onOpenInstalled?.(row || entry) });
    } else if (!entry.works.ok) {
      primary = kit.button({ label: t('detailInstall'), kind: 'primary', icon: 'download', disabled: true,
        disabledReason: entry.works.reason === 'platform' ? t('installNotHere') : t('installNeedsNewer') });
    } else {
      primary = kit.button({ label: t('detailInstall'), kind: 'primary', icon: 'download', onClick: () => onInstall?.(entry) });
      kit.disableForReadOnly(primary);
    }
  }
  const docs = entry.docsUrl ? kit.button({ label: t('detailDocs'), kind: 'secondary', icon: 'external', title: entry.docsUrl, onClick: () => openExternal(entry.docsUrl) }) : null;
  const actions = (primary || docs) ? h('div', { class: 'hs-market-detail-actions' }, primary?.el, docs?.el) : null;

  // ---------- notes ----------
  const notes = [];
  if (entry.removed) {
    notes.push(kit.infoCallout({ tone: 'danger', icon: 'slash-circle', title: t('detailRemovedTitle'), text: [entry.removedReason, entry.removedDate ? t('detailRemovedOn', { date: shortDate(fmt, entry.removedDate) }) : ''].filter(Boolean).join(' ') }));
  } else if (desktopOnly) {
    notes.push(kit.notInStudio({ kind: 'desktop-only' }));
  } else if (!entry.works.ok && entry.works.reason === 'platform') {
    notes.push(kit.infoCallout({ tone: 'warn', title: t('installNotHere'), text: t('notThisMac') }));
  } else if (!entry.works.ok && entry.works.reason === 'hermes') {
    notes.push(kit.infoCallout({ tone: 'warn', title: t('installNeedsNewer'), text: entry.works.minimum ? t('newerHermesText', { version: entry.works.minimum, current: HERMES_VERSION }) : t('newerHermesAnyText', { current: HERMES_VERSION }) }));
  }
  if (!entry.removed && !desktopOnly && (row?.hasDesktopHalf || verdict?.kind === 'agent+desktop')) notes.push(kit.notInStudio({ kind: 'desktop-half' }));
  else if (!entry.removed && !desktopOnly && !installed && entry.category === 'desktop' && entry.works.ok && !verdict) {
    notes.push(kit.infoCallout({ tone: 'neutral', icon: 'market:window', text: t('desktopCategoryHint') }));
  }
  if (job?.running) notes.push(kit.infoCallout({ tone: 'info', icon: 'clock', text: job.step === 'inspecting' ? t('detailCheckingNote', { agent: profile }) : t('detailInstallingNote', { agent: profile }) }));

  // ---------- status on this agent ----------
  let status = null;
  if (installed && !entry.removed) {
    const on = row ? row.on : entry.runtimeStatus === 'enabled';
    const never = row ? row.neverEnabled : entry.runtimeStatus === 'inactive';
    const state = on ? t('statusOn') : never ? t('statusNotEnabled') : t('statusOff');
    const rows = [kit.row({ kv: true, title: t('inspStatus'), meta: kit.statusDot({ tone: on ? 'ok' : 'neutral', label: state }) })];
    if (entry.updateAvailable || row?.updateAvailable) rows.push(kit.row({ kv: true, title: t('detailUpdate'), meta: t('statusUpdate') }));
    status = kit.insetGroup({ title: t('detailOnAgent', { agent: profile }), rows }).el;
  }

  // ---------- about ----------
  // A removed entry's description is usually its removal reason, already in the callout above (w1check).
  const about = entry.description && !(entry.removed && entry.description === entry.removedReason) ? h('section', { class: 'hs-market-section' },
    h('h3', { class: 'hs-market-section-title', text: entry.removed ? t('detailRemovedTitle') : t('detailAbout') }),
    h('p', { class: 'hs-market-about', text: entry.description })) : null;

  // ---------- screenshots (remote images through the native proxy; monogram on error, offline, read-only) ----------
  const shots = entry.screenshots.length ? h('section', { class: 'hs-market-section' },
    h('h3', { class: 'hs-market-section-title', text: t('detailScreens') }),
    h('div', { class: 'hs-market-shots' }, ...entry.screenshots.slice(0, 6).map((url, index) => {
      const label = t('screenAlt', { n: index + 1, title: entry.title });
      const tile = !ctx.api.readOnly
        ? kit.imageTile({ src: url, name: entry.title, id: `${entry.name}-shot-${index}`, size: 96, fit: 'cover', alt: label })
        : { el: kit.monogram(entry.title, { id: `${entry.name}-shot-${index}`, size: 96 }) };
      return h('div', { class: 'hs-market-shot', title: label }, tile.el);
    }))) : null;

  // ---------- what it adds ----------
  let adds = null;
  if (!entry.removed) {
    const caps = entry.capabilities;
    const addRows = [
      ['addsTools', caps.tools], ['addsHooks', caps.hooks], ['addsMiddleware', caps.middleware], ['addsKeys', caps.env],
    ].filter(([, list]) => list.length).map(([key, list]) => kit.row({ kv: true, title: t(key), meta: h('span', { class: key === 'addsKeys' || key === 'addsTools' ? 'hs-market-mono' : '', text: list.join(', ') }) }));
    adds = kit.insetGroup({ title: t('detailAdds'), rows: addRows.length ? addRows : [kit.row({ title: t('addsNothing') })] }).el;
  }

  // ---------- known issues ----------
  const issues = entry.knownIssues.length
    ? kit.insetGroup({ title: t('detailIssues'), count: entry.knownIssues.length, rows: entry.knownIssues.map((text) => kit.row({ leading: 'warning', title: text })) }).el
    : null;

  // ---------- compatibility ----------
  let compat = null;
  if (!entry.removed) {
    const platforms = entry.platforms.length ? entry.platforms.map(platformLabel).join(' · ') : t('worksAnywhere');
    const needs = requiresHermes(entry.requires);
    const needsText = !entry.requires ? t('needsAny') : needs.minimum ? t('needsMin', { version: needs.minimum }) : t('needsSpec', { spec: entry.requires });
    const verdictGlyph = (ok) => kit.icon(ok ? 'check' : 'warning', { size: 12, label: ok ? t('statusOn') : t('installNotHere') });
    compat = kit.insetGroup({ title: t('detailCompat'), rows: [
      kit.row({ kv: true, title: t('worksOn'), meta: h('span', { class: ['hs-market-verdict', entry.works.reason === 'platform' ? 'is-bad' : 'is-ok'] }, platforms, verdictGlyph(entry.works.reason !== 'platform')) }),
      kit.row({ kv: true, title: t('needsHermes'), meta: h('span', { class: ['hs-market-verdict', entry.works.reason === 'hermes' ? 'is-bad' : 'is-ok'] }, needsText, verdictGlyph(entry.works.reason !== 'hermes')) }),
    ] }).el;
  }

  // ---------- source ----------
  const sourceRows = [];
  if (entry.maintainer) sourceRows.push(kit.row({ kv: true, title: t('sourceMaintainer'), meta: entry.maintainer }));
  if (!entry.removed) sourceRows.push(kit.row({ kv: true, title: t('sourceTier'), meta: h('span', { class: 'hs-market-tier-cell' }, tierBadge(kit, t, entry.tier), h('span', { class: 'hs-market-tier-help', text: t(`tierHelp_${entry.tier || 'community'}`) })) }));
  if (entry.repoLabel) sourceRows.push(kit.row({ kv: true, title: t('sourceRepo'), meta: h('span', { class: 'hs-market-mono', text: entry.repoLabel }) }));
  if (entry.shaShort) sourceRows.push(kit.row({ kv: true, title: t('sourcePin'), meta: h('span', { class: 'hs-market-mono', text: entry.shaShort, title: entry.sha }) }));
  const source = sourceRows.length ? kit.insetGroup({ title: t('detailSource'), rows: sourceRows }).el : null;

  const el = h('div', { class: 'hs-market-detail', dataset: { name: entry.name, category: entry.category || '', glyph: categoryGlyph(entry.category) } },
    banner, head, actions, ...notes, status, about, shots, adds, issues, compat, source);
  return { el, primary };
}
