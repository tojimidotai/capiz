// Capiz: the first screen ("What would you like to do first?", the step "start" of onboarding-flow.mjs) and what Agents shows on a Mac
// without Hermes. Plain functions: they turn what is known (Hermes, the set-up on this Mac) into words and HTML; sidepanel.js has the clicks.
// The state of the set-up is SetupState in SetupTypes.swift; examples: tests/setup/contract/states.json.

import { escapeHtml } from './common.mjs';
import { stripInvisibles } from './text-safety.mjs';
import { iconSVG } from '../studio/icons.mjs';
import { bytes } from '../studio/format.mjs';

/** The public page of Hermes Agent, the same address as in the Help menu: it opens in the browser without a question (SecurityRules.swift). */
export const HERMES_PAGE = 'https://hermes-agent.nousresearch.com/docs';
/** Which page a choice opens. What is not here stays in Agents. */
const START_PAGES = Object.freeze({ chat: 'local-chat', look: 'local-chat', code: 'code' });
/** The page behind the first start, or undefined. "Skip setup" is a look around too: without Hermes there is nothing to do in Agents yet. */
export const startPage = (reason, hermes) => START_PAGES[reason === 'skip' && hermes === 'missing' ? 'look' : reason];
const SPEED = 50_000_000 / 8; // the example in "about 16 minutes at 50 Mbit/s", bytes in a second

/**
 * Where Hermes stands, from what native/boot.mjs found (Capiz.gateway): 'connected', 'running' (but not connected), 'installed' (its app is
 * here, not running), 'silent' (it was here before, or its socket gives no answer) or 'missing'.
 */
export function hermesCase(gateway, connected = false) {
  if (connected) return 'connected';
  const { state = '', bundledEngineAvailable = false, seen = false } = gateway || {};
  if (state && !['stopped', 'unreachable', 'unknown'].includes(state)) return 'running';
  if (bundledEngineAvailable) return 'installed';
  return seen || ['unreachable', 'unknown'].includes(state) ? 'silent' : 'missing';
}

/** The state of the set-up as setup.get and 'setup-changed' give it, or null when it can't be used: then the cards only say "Open". */
export function readSetup(value) {
  const state = value?.state ?? value;
  return state?.mac && state.engine && Array.isArray(state.models) && typeof state.use === 'string' ? state : null;
}

function agentsCard({ here, agents, busy, failed }, t) {
  const open = { button: t('ui.open') };
  const card = {
    connected: { ...open, chip: 'ready', icon: 'check', need: agents > 0 ? t('onboarding.start.agents_ready', { count: agents }) : t('onboarding.start.agents_running') },
    running: { ...open, icon: 'info', need: t('onboarding.start.agents_running') },
    installed: { button: t('onboarding.start.agents_start'), icon: 'info', need: t('onboarding.start.agents_stopped') },
    silent: { button: t('onboarding.start.agents_connect'), icon: 'info', need: t('onboarding.start.agents_silent') },
    missing: { button: t('onboarding.start.agents_how'), icon: 'info', need: t('onboarding.start.agents_missing') },
  }[here];
  if (busy) return { ...card, busy: true, need: t(here === 'installed' ? 'onboarding.start.agents_starting' : 'onboarding.start.agents_connecting') };
  if (failed && !['connected', 'missing'].includes(here)) return { ...card, icon: 'warning', failed: true, need: t(here === 'installed' ? 'onboarding.start.agents_not_started' : 'onboarding.start.agents_no_answer') };
  return card;
}

/** The name of another engine. It comes from a program that Capiz did not make: one short line without signs that nobody sees. */
const engineText = (name) => Array.from(stripInvisibles(String(name ?? '').slice(0, 400)).replace(/\s+/g, ' ').trim()).slice(0, 40).join('') || 'another engine';

/** Chat or Code. `setUp`: the click starts the set-up (only Chat; Code shows first what it needs). */
function modelCard(goal, setup, t) {
  const open = { button: t('ui.open') };
  if (!setup) return open;
  const { mac, engine, job, use } = setup;
  // Another engine (Ollama, LM Studio …) is like the app: it has its own models, and Capiz gets none for it.
  const other = use === 'other' ? engineText(setup.other?.name) : '';
  const app = use === 'app' || Boolean(other);
  const here = setup.models.find((model) => model.id === setup.uses?.[goal] && model.here) ?? setup.models.find((model) => model.here);
  const first = setup.models.find((model) => model.start);
  const part = goal === 'code' && !setup.omp ? setup.ompSize : 0;
  const get = { engine: app || engine.version ? 0 : engine.download, model: app || here || !first ? 0 : Math.max(0, first.bytes - (first.got || 0)) };
  const base = get.engine + get.model;
  // The button says whose program it gets. Where only the model is missing there is nothing to install.
  const setUp = { icon: 'download', button: t(goal !== 'chat' ? 'onboarding.start.set_up' : get.engine ? 'onboarding.start.set_up_omlx' : 'onboarding.start.set_up_here') };
  // A job for the other card says nothing here, when all that this one needs is on this Mac.
  if (!app && ['chat', 'code'].includes(job?.goal) && (setup.coming || job.goal === goal || base || part)) {
    return { ...open, icon: 'info', need: t(['stopped', 'failed'].includes(job.state) ? 'onboarding.start.unfinished' : 'onboarding.start.coming') };
  }
  if (!app && mac.problem && !engine.version) {
    const tooNew = Number.parseInt(mac.system, 10) >= 28;
    return { ...open, chip: '', icon: 'info', need: t(tooNew ? 'onboarding.start.system_new' : 'onboarding.start.system_old', { system: mac.system }) };
  }
  if (!app && engine.broken) return { ...open, icon: 'warning', need: t('onboarding.start.broken') };
  if (other) return part ? { ...setUp, need: t('onboarding.start.code_other', { name: other, size: bytes(part) }) } : { ...open, icon: setup.other?.problem ? 'info' : 'check', need: t('onboarding.start.other', { name: other }) };
  if (app) return part ? { ...setUp, need: t('onboarding.start.code_app', { size: bytes(part) }) } : { ...open, icon: 'check', need: t('onboarding.start.app') };
  if (!base && !part) return here ? { ...open, chip: 'ready', icon: 'check', need: t('onboarding.start.model_here', { name: here.name }) } : open;
  if (goal === 'code') {
    const key = part && base ? 'code_need' : part ? 'code_part' : 'code_model';
    return { ...setUp, need: t(`onboarding.start.${key}`, { base: bytes(base), size: bytes(part) }) };
  }
  const key = get.engine && get.model ? 'chat_need' : get.model ? 'chat_model' : 'chat_engine';
  const time = t('onboarding.start.minutes', { count: Math.max(1, Math.round(base / SPEED / 60)) });
  return { ...setUp, setUp: true, need: t(`onboarding.start.${key}`, { name: first?.name || '', size: bytes(base), time, free: bytes(mac.free) }) };
}

/** The three cards in their order: { id, icon, title, text, example, need, button, chip?, main, busy?, failed?, setUp? }. */
export function startCards({ hermes = { here: 'missing' }, setup = null } = {}, t = (key) => key) {
  const main = hermes.here === 'missing' ? 'chat' : 'agents';
  const own = { agents: agentsCard(hermes, t), chat: modelCard('chat', setup, t), code: modelCard('code', setup, t) };
  return [['agents', 'chats', 'studio.nav.chat'], ['chat', 'local-chat', 'studio.nav.local-chat'], ['code', 'code', 'studio.nav.code']].map(([id, glyph, name]) => ({
    id, glyph, title: t(name), text: t(`onboarding.start.${id}_text`), example: t(`onboarding.start.${id}_example`),
    ...own[id], main: id === main, chip: own[id].chip ?? (id === main && id === 'chat' ? 'start' : ''),
  }));
}

/** What is inside a card. The button is named after the card too: "Open, Chat". */
export function startCardHtml(card, t = (key) => key) {
  const { id } = card;
  const chip = card.chip ? `<span class="hs-k-badge ${card.chip === 'ready' ? 'is-ok' : 'is-accent'}">${escapeHtml(t(card.chip === 'ready' ? 'ui.ready' : 'onboarding.start.start_here'))}</span>` : '';
  const mark = card.busy ? '<span class="hs-k-spinner"></span>' : card.icon ? iconSVG(card.icon, 15) : '';
  return `
    <span class="first-start-icon" aria-hidden="true">${iconSVG(card.glyph, 18)}</span>
    <div class="first-start-name"><h3 id="firstStart-${id}">${escapeHtml(card.title)}</h3>${chip}</div>
    <p class="first-start-text">${escapeHtml(card.text)}</p>
    <p class="first-start-example"><span>${escapeHtml(t('onboarding.start.example'))}</span>${escapeHtml(card.example)}</p>
    <p class="first-start-need${card.failed ? ' is-failed' : ''}" id="firstStartNeed-${id}"${card.need ? '' : ' hidden'}><span class="first-start-mark" aria-hidden="true">${mark}</span><span>${escapeHtml(card.need || '')}</span></p>
    <div class="first-start-act"><button type="button" class="hs-k-btn is-large ${card.main ? 'is-primary' : 'is-secondary'}${card.busy ? ' is-busy' : ''}" id="firstStartButton-${id}" data-first="${id}"${card.busy ? ' aria-disabled="true"' : ''} aria-labelledby="firstStartButton-${id} firstStart-${id}"${card.need ? ` aria-describedby="firstStartNeed-${id}"` : ''}>${escapeHtml(card.button)}</button></div>`;
}

/** The step around the cards. Below them, for whoever has Ollama or LM Studio and should not load gigabytes for nothing, stands that Capiz can use those. The cards are empty here: the flow fills each one and draws it again only when it changed. */
export function startHtml(t = (key) => key) {
  return `
    <div class="first-start">
      <div class="first-start-in">
        <h2 class="onboarding-title" id="onboardingStepTitle" tabindex="-1">${escapeHtml(t('onboarding.start.title'))}</h2>
        <p class="onboarding-body">${escapeHtml(t('onboarding.start.body'))}</p>
        <div class="first-start-cards">${['agents', 'chat', 'code'].map((id) => `<section class="first-start-card hs-ui" role="group" aria-labelledby="firstStart-${id}" data-first-card="${id}"></section>`).join('')}</div>
        <div class="first-start-look">
          <button type="button" class="hs-k-btn first-start-quiet" data-first="look">${escapeHtml(t('onboarding.start.look'))}${iconSVG('chevron-right', 11)}</button>
          <span>${escapeHtml(t('onboarding.start.engines'))}</span>
        </div>
      </div>
    </div>
    <div class="first-start-foot">
      <button type="button" class="hs-k-btn first-start-quiet" data-first="style">${escapeHtml(t('onboarding.start.style'))}</button>
      <button type="button" class="hs-k-btn is-secondary first-start-language" data-first="language" aria-haspopup="menu"></button>
    </div>`;
}

export function startLanguageHtml({ name, lang }, t = (key) => key) {
  return `${iconSVG('globe', 14)}<span class="sr-only">${escapeHtml(t('settings.language.label'))}: </span><span lang="${escapeHtml(lang)}">${escapeHtml(name)}</span>${iconSVG('chevron-updown', 11)}`;
}

/** Agents on a Mac without Hermes: what agents do, and the way to Hermes. `busy` and `failed` belong to "look again". */
export function agentsIntroHtml({ busy = false, failed = false } = {}, t = (key) => key) {
  const say = (key) => escapeHtml(t(`onboarding.intro.${key}`));
  const list = (...keys) => keys.map((key) => `<li>${say(key)}</li>`).join('');
  const files = ['a', 'b', 'c'].map((key, i) => `<li><span>scan 014${i + 2}</span>${iconSVG('chevron-right', 9)}<b>${say(`files_${key}`)}</b></li>`).join('');
  const head = (icon, title, note) => `<p class="agents-intro-head">${iconSVG(icon, 13)}<b>${say(title)}</b><span>${say(note)}</span></p>`;
  const cards = [
    ['morning', `${head('routines', 'morning_head', 'morning_note')}<ul>${list('morning_a', 'morning_b', 'morning_c')}</ul>`],
    ['messenger', `<p class="agents-intro-asked">${say('messenger_a')}</p><p class="agents-intro-answer">${say('messenger_b')}</p>`],
    ['files', `${head('folder', 'files_head', 'files_note')}<ul class="is-moves">${files}</ul>`],
  ].map(([id, picture]) => `<section class="hs-k-card"><div class="agents-intro-picture" aria-hidden="true">${picture}</div><h2>${say(`${id}_title`)}</h2><p>${say(`${id}_text`)}</p></section>`).join('');
  return `
    <h1 id="agentsIntroTitle" tabindex="-1">${say('title')}</h1>
    <p class="agents-intro-lead">${say('body')}</p>
    <div class="agents-intro-cards">${cards}</div>
    <section class="hs-k-card agents-intro-get">
      <div><p><b>${say('need')}</b></p><p>${say('need_more')}</p></div>
      <div class="agents-intro-act">
        <button type="button" class="hs-k-btn is-large is-primary" data-intro="get">${say('get')}${iconSVG('external', 13)}</button>
        <button type="button" class="hs-k-btn is-large is-plain${busy ? ' is-busy' : ''}" data-intro="look"${busy ? ' aria-disabled="true"' : ''}>${say('look')}</button>
      </div>
      <p class="agents-intro-looked" role="status">${busy ? `<span class="hs-k-spinner" aria-hidden="true"></span>${say('looking')}` : failed ? say('not_found') : ''}</p>
    </section>
    <p class="agents-intro-note">${say('without')}</p>`;
}
