// The first screen ("What would you like to do first?") and Agents on a Mac without Hermes: Capiz/Web/lib/first-start.mjs, onboarding-flow.mjs
// and what sidepanel.js does with a choice. The words of the cards are plain functions, tried with the examples of the contract. Everything
// else runs the whole page (sidepanel.html, boot.mjs, the shell) in an offscreen WebKit view, with real clicks and keys and a stand-in for the
// native side (../first-start/page.js). Nothing here can reach a real Hermes, a real oMLX or the internet.
import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { build, play, skip } from '../../chat/web/tool.mjs';

const WEB = new URL('../../../Capiz/Web/', import.meta.url);
const { HERMES_PAGE, agentsIntroHtml, hermesCase, readSetup, startCardHtml, startCards, startHtml, startPage } = await import(new URL('lib/first-start.mjs', WEB).href);
const { default: english } = await import(new URL('lib/locales/en.mjs', WEB).href).then((m) => ({ default: m.default ?? m.messages ?? Object.values(m)[0] }));
const states = JSON.parse(readFileSync(new URL('../../setup/contract/states.json', import.meta.url), 'utf8'));
const PAGE = readFileSync(new URL('../first-start/page.js', import.meta.url), 'utf8');

/** The English words; a key that is not there or a gap that nobody filled is a fault. */
const t = (key, params = {}) => {
  let text = english[key];
  if (text && typeof text === 'object') text = params.count === 1 ? text.one : text.other;
  assert.ok(text, `no text for ${key}`);
  return text.replace(/\{(\w+)\}/g, (_, name) => { assert.ok(params[name] !== undefined && params[name] !== '', `${key}: {${name}} is empty`); return params[name]; });
};
const cardsOf = (name, here = 'missing') => Object.fromEntries(startCards({ hermes: { here }, setup: name && readSetup(states[name]) }, t).map((card) => [card.id, card]));
const short = ({ need = '', button, chip = '', setUp = false }) => [need, button, chip, setUp];

// ---------- the words ----------

test('no Hermes found is not said as a Mac without one, and the settings say what "Run first-time setup again" shows now', () => {
  for (const key of ['onboarding.start.agents_missing', 'onboarding.intro.need_more']) assert.match(english[key], /Capiz did not find it on this Mac\./, key);
  assert.doesNotMatch(agentsIntroHtml({}, t) + cardsOf('nothing').agents.need, /not on this Mac yet/);
  const html = readFileSync(new URL('sidepanel.html', WEB), 'utf8');
  const [, key, text] = html.match(/id="rerunOnboardingButton"[\s\S]*?<small data-i18n="([^"]+)">([^<]+)</);
  assert.equal(english[key], text);
  assert.match(text, /first screen/);
  // A key that another language has would keep its old promise there.
  for (const name of readdirSync(new URL('lib/locales/', WEB))) if (name !== 'en.mjs') assert.ok(!readFileSync(new URL(`lib/locales/${name}`, WEB), 'utf8').includes(`"${key}"`), name);
});

test('Hermes: five cases, and only a Mac that never had it counts as one without it', () => {
  const cases = [
    [{ state: 'ready', listener: 'x' }, true, 'connected'], [{ state: 'ready' }, false, 'running'], [{ state: 'starting' }, false, 'running'],
    [{ state: 'stopped', bundledEngineAvailable: true }, false, 'installed'], [{ state: 'stopped', seen: true }, false, 'silent'],
    [{ state: 'unreachable' }, false, 'silent'], [{ state: 'unknown' }, false, 'silent'], [{ state: 'stopped' }, false, 'missing'], [undefined, false, 'missing'],
  ];
  for (const [gateway, connected, wanted] of cases) assert.equal(hermesCase(gateway, connected), wanted, JSON.stringify(gateway));
});

test('Chat and Code: what a click would get, with its size, and never a promise that is not true', () => {
  const nothing = cardsOf('nothing');
  assert.deepEqual(short(nothing.chat), ['Gets oMLX, a free program by another maker, and the model Gemma 4 E4B. 6 GB, about 16 minutes at 50 Mbit/s. 206 GB free.', 'Set up oMLX on this Mac', 'start', true]);
  assert.deepEqual(short(nothing.code), ['Uses the same model as Chat (6 GB), plus one part of 363 MB: oh-my-pi, a free coding agent.', 'Set up', '', false], 'Code shows first what it needs');
  assert.deepEqual(short(cardsOf('app').chat), ['Uses your oMLX app.', 'Open', 'start', false]);
  assert.deepEqual(short(cardsOf('ready').chat), ['Gemma 4 E4B is on this Mac.', 'Open', 'ready', false]);
  assert.deepEqual(short(cardsOf('too-old').chat), [`Models on this Mac need macOS 15 or newer. You have macOS ${states['too-old'].mac.system}.`, 'Open', '', false]);
  for (const name of ['engine', 'model', 'waiting', 'starting']) assert.deepEqual(short(cardsOf(name).chat).slice(0, 2), ['Capiz is setting it up.', 'Open'], name);
  for (const name of ['stopped', 'no-space', 'damaged', 'start-failed']) assert.deepEqual(short(cardsOf(name).chat).slice(0, 2), ['The set-up is not finished yet.', 'Open'], name);
  assert.deepEqual(short(cardsOf('broken').chat), ['oMLX has stopped.', 'Open', 'start', false]);
  // Only oh-my-pi did not come: that is no news about Chat.
  const { chat, code } = cardsOf('ready-omp-failed');
  assert.deepEqual([short(chat).slice(0, 3), short(code).slice(0, 2)], [['Gemma 4 E4B is on this Mac.', 'Open', 'ready'], ['The set-up is not finished yet.', 'Open']]);
  assert.equal(cardsOf('app-gets-own').chat.need, 'Uses your oMLX app.');
  // A macOS that no engine can be got for says nothing against the one that is here.
  const old = { ...states.ready, mac: { ...states.ready.mac, system: '14.6', problem: 'system' } };
  assert.equal(startCards({ setup: old }, t)[1].need, 'Gemma 4 E4B is on this Mac.');
  // Without a set-up (an older app, the test mode, a broken answer) the cards only open their page.
  for (const setup of [null, {}, { state: null }, { mac: {}, engine: {}, models: 'x' }]) {
    const [, chat, code] = startCards({ setup: readSetup(setup) }, t);
    assert.deepEqual([short(chat), short(code)], [['', 'Open', 'start', false], ['', 'Open', '', false]]);
  }
});

test('the button says "oMLX" only where it gets oMLX, and another engine that is used stays the one', () => {
  const engineHere = structuredClone(states.nothing);
  engineHere.engine.version = engineHere.engine.offered;
  assert.deepEqual([startCards({ setup: engineHere }, t)[1].button, startCards({ setup: engineHere }, t)[1].setUp], ['Set up on this Mac', true]);
  const other = (change = {}, set = {}) => startCards({ setup: { ...structuredClone(states.nothing), use: 'other', other: { port: 11434, name: 'Ollama', kind: 'ollama', context: 32768, ...change }, ...set } }, t);
  const [, chat, code] = other();
  assert.deepEqual([short(chat), short(code)], [['Uses Ollama.', 'Open', 'start', false], ['Uses Ollama, plus one part of 363 MB: oh-my-pi, a free coding agent.', 'Set up', '', false]], 'no offer to get oMLX and gigabytes');
  assert.equal(other({}, { omp: true })[2].need, 'Uses Ollama.');
  // A job for Capiz's own beside it says nothing here, and the name stays a name.
  assert.equal(other({}, { job: states.model.job, coming: false })[1].need, 'Uses Ollama.');
  const [, odd] = other({ name: `<img src=x>\n\u202e${'long '.repeat(40)}` });
  assert.ok(odd.need.length < 60 && !/[\n\u202e]/.test(odd.need), odd.need);
  assert.ok(!startCardHtml(odd, t).includes('<img'));
});

test('every example of the contract gives whole sentences, one main card, and buttons that name their card', () => {
  for (const name of [null, ...Object.keys(states)]) {
    for (const here of ['connected', 'running', 'installed', 'silent', 'missing']) {
      for (const more of [{}, { busy: true }, { failed: true }]) {
        const cards = startCards({ hermes: { here, agents: 1, ...more }, setup: name && readSetup(states[name]) }, t);
        assert.deepEqual(cards.filter((card) => card.main).map((card) => card.id), [here === 'missing' ? 'chat' : 'agents']);
        for (const card of cards) {
          const html = startCardHtml(card, t);
          assert.match(html, new RegExp(`id="firstStartButton-${card.id}" data-first="${card.id}".*aria-labelledby="firstStartButton-${card.id} firstStart-${card.id}"`));
          assert.doesNotMatch(html, /undefined|NaN|\bnull\b|<button[^>]* disabled/);
        }
        if (name && ['no-space', 'nothing'].includes(name)) assert.ok(cards[1].setUp !== true || cards[1].need.includes('GB free'), 'who gives a click for gigabytes sees them');
      }
    }
  }
  assert.doesNotMatch(startCardHtml({ ...startCards({}, t)[1], need: '<img src=x>' }, t), /<img/, 'names from outside stay text');
  assert.match(agentsIntroHtml({ failed: true }, t), /still not there/);
  assert.equal(HERMES_PAGE, /https:\/\/hermes-agent\.nousresearch\.com\/docs/.exec(readFileSync(new URL('../Sources/App/AppDelegate.swift', WEB), 'utf8'))?.[0], 'the address of the Help menu');
});

test('which page comes after the first start: "Skip setup" is Chat only where there is no Hermes', () => {
  assert.deepEqual(['chat', 'look', 'code', 'agents', ''].map((reason) => startPage(reason, 'missing')), ['local-chat', 'local-chat', 'code', undefined, undefined]);
  assert.deepEqual(['missing', 'silent', 'installed', 'running', 'connected'].map((here) => startPage('skip', here)), ['local-chat', undefined, undefined, undefined, undefined]);
});

test('whoever has another engine reads on the first screen that Capiz can use it, before gigabytes are loaded', () => {
  const html = startHtml(t);
  assert.match(html, /data-first="look">[\s\S]*You have Ollama or LM Studio\? You can use that instead: add it on the page Models\./);
});

// ---------- the page ----------

const run = async (world, script, size = { width: 1240, height: 820 }) => {
  const { result, noise } = await play('window,bare', `const WORLD = ${JSON.stringify(world)}; ${PAGE}\n${script}`, size);
  // The scene is another address than the app's, so its policy refuses the logo and the ink art. The browser has one harmless line of its own.
  const faults = noise.split('\n').filter((line) => line && !/^csp: img-src capiz-demo:\/\/app\/.*\/assets\/img\/|ResizeObserver loop|^missing \/__proxy\//.test(line));
  assert.deepEqual(faults, []);
  return result;
};
const HERMES = { ready: true, profiles: ['ada', 'max'] };

describe('the page', { skip, concurrency: 3 }, () => {
  before(build);

  test('a new person: nothing is loaded and nothing decided before the click; Chat takes over without a glimpse of Agents', async () => {
    const seen = await run({ setup: states.nothing }, `
      await boot();
      const welcome = [flow().dataset.step, kept.hermesBrowserSettings.colorMode];
      await demoPress('ArrowRight');
      welcome.push(flow().dataset.step);
      await still();
      await demoClick(flow().querySelector('[data-onboarding-start]'));
      await until('the first screen', () => flow().dataset.step === 'start');
      await still();
      const title = [flow().querySelector('.onboarding-title').textContent, flow().getAttribute('aria-label'), document.activeElement.id];
      // Arrows and a swipe do nothing here; Tab goes round inside.
      await demoPress('ArrowRight', 'ArrowLeft', 'ArrowRight', 'Escape');
      for (const dx of [-300, 300]) {
        flow().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 600, clientY: 300 }));
        flow().dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 600 + dx, clientY: 300 }));
      }
      await wait(700);
      const after = [flow().dataset.step, flow().className, visible(flow().querySelector('.onboarding-nav')), visible(flow().querySelector('.onboarding-skip'))];
      const round = [];
      for (let i = 0; i < 7; i += 1) { await demoPress('Tab'); round.push(document.activeElement.dataset.first); }
      await demoPress('shift+Tab');
      round.push(document.activeElement.dataset.first);
      const shown = cards();
      const before = [calls('setup.start').length, calls('gateway.start').length, kept.hermesOnboardingCompleted ?? null];
      await demoClick(first('chat'));
      const start = calls('setup.start');
      await wait(120);
      const flag = kept.hermesOnboardingCompleted;
      let glimpse = 0;
      while (!flow().hidden) { if (visible(document.querySelector('.bottom-dock')) || visible(document.getElementById('agentsIntro'))) glimpse += 1; await new Promise(requestAnimationFrame); }
      await wait(100);
      return { welcome, title, after, round, shown, before, start, flag, glimpse, page: shownPage(), last: kept['hs.studio.startPage'], field: document.activeElement === document.getElementById('promptInput') };`);
    assert.deepEqual(seen.welcome, ['welcome', 'system', 'welcome'], 'the colours of the Mac');
    assert.deepEqual(seen.title, ['What would you like to do first?', 'Set up Capiz', 'onboardingStepTitle']);
    assert.deepEqual([seen.after[0], seen.after[2], seen.after[3]], ['start', false, false]);
    assert.doesNotMatch(seen.after[1], /is-(finishing|exiting)/);
    assert.deepEqual(seen.round, ['agents', 'chat', 'code', 'look', 'style', 'language', 'agents', 'language']);
    assert.deepEqual(Object.entries(seen.shown).map(([id, { button, chip, main }]) => [id, button, chip, main]),
      [['agents', 'See how it works', '', false], ['chat', 'Set up oMLX on this Mac', 'Start here', true], ['code', 'Set up', '', false]]);
    assert.deepEqual(seen.before, [0, 0, null]);
    assert.deepEqual(seen.start, [{ goal: 'chat' }], 'inside the click, once');
    assert.deepEqual([seen.flag, seen.glimpse, seen.page, seen.last, seen.field], [true, 0, 'local-chat', 'local-chat', false]);
  });

  test('the cards follow the set-up while they are shown and keep the keyboard; only an offer starts something', async () => {
    const seen = await run({ hermes: HERMES, setup: states.nothing }, `
      await open();
      const states = ${JSON.stringify({ app: states.app, 'too-old': states['too-old'], ready: states.ready })};
      const agents = card('agents');
      first('chat').focus();
      const rows = {};
      for (const [name, state] of Object.entries(states)) { setupSays(state); rows[name] = [card('chat'), card('code').button, document.activeElement.dataset.first]; }
      const same = first('agents').isConnected && document.activeElement === first('chat');
      await demoClick(first('chat'));
      await until('Chat', () => shownPage() === 'local-chat');
      return { agents, rows, same, started: calls('setup.start').length };`);
    assert.deepEqual(seen.agents, { need: 'Hermes is running on this Mac. 2 agents are ready.', chip: 'Ready', button: 'Open', main: true, failed: false, busy: false });
    assert.deepEqual(Object.values(seen.rows).map(([chat, , focus]) => [chat.button, chat.main, focus]), [['Open', false, 'chat'], ['Open', false, 'chat'], ['Open', false, 'chat']]);
    assert.match(seen.rows.app[0].need, /your oMLX app/);
    assert.match(seen.rows['too-old'][0].need, /macOS 15 or newer/);
    assert.equal(seen.rows.ready[0].chip, 'Ready');
    assert.deepEqual([seen.same, seen.started], [true, 0]);
  });

  test('Code opens its page and starts nothing; "Look around first" is Chat', async () => {
    const seen = await run({ setup: states.nothing }, `
      await open();
      await demoClick(first('code'));
      await until('Code', () => shownPage() === 'code' && flow().hidden);
      const code = [calls('setup.start').length, kept.hermesOnboardingCompleted];
      // "Run first-time setup again" from another page: it is seen there, resets nothing, and still nothing starts by itself.
      const before = JSON.stringify([kept.hermesBrowserSettings, kept.hermesBrowserLocale]);
      document.getElementById('rerunOnboardingButton').click();
      await until('the welcome', () => !flow().hidden && flow().dataset.step === 'welcome');
      await wait(100);
      const again = [visible(flow()), shownPage(), JSON.stringify([kept.hermesBrowserSettings, kept.hermesBrowserLocale]) === before];
      await still();
      await demoClick(flow().querySelector('[data-onboarding-start]'));
      await until('the first screen', () => flow().dataset.step === 'start');
      await still();
      await wait(300);
      again.push(kept.hermesBrowserLocale ?? null, calls('setup.start').length, calls('gateway.start').length);
      await demoClick(first('look'));
      await until('Chat', () => shownPage() === 'local-chat' && flow().hidden);
      return { code, again, started: calls('setup.start').length };`);
    assert.deepEqual(seen.code, [0, true]);
    assert.deepEqual(seen.again.slice(0, 3), [true, 'chat', true]);
    assert.deepEqual(seen.again.slice(4), [0, 0]);
    assert.equal(seen.started, 0);
  });

  test('Agents with Hermes connected: straight to the agents, with the keyboard in the field', async () => {
    const seen = await run({ hermes: HERMES }, `
      await open();
      await demoClick(first('agents'));
      await until('the end', () => flow().hidden);
      await wait(50);
      return [shownPage(), visible(document.querySelector('.bottom-dock')), document.activeElement.id, calls('gateway.start').length, document.getElementById('agentsIntro').hidden, kept.hermesOnboardingCompleted];`);
    assert.deepEqual(seen, ['chat', true, 'promptInput', 0, true, true]);
  });

  test('Agents with Hermes installed but not running: the card says that it starts, that it failed, and lets go when it answers', async () => {
    const seen = await run({ hermes: { ok: false, state: 'stopped', bundledEngineAvailable: true }, startTakes: 300 }, `
      await open();
      const idle = card('agents');
      first('agents').focus();
      await demoPress('Enter');
      await wait(100);
      const busy = [card('agents'), flow().querySelector('[aria-live]').textContent, first('agents').getAttribute('aria-disabled')];
      first('agents').click(); // a second click while it works does nothing (a real one would take the keyboard away, as on every Mac)
      await until('the failure', () => card('agents').failed);
      const failed = [card('agents'), flow().dataset.step, document.activeElement.dataset.first, visible(flow()), kept.hermesOnboardingCompleted ?? null, calls('gateway.start').length];
      world.start = (all) => { all.hermes = { ready: true, profiles: ['ada'], bundledEngineAvailable: true }; return { ok: true, apiOrigin: LISTENER }; };
      await demoPress('Enter');
      await until('the end', () => flow().hidden);
      await wait(50);
      return { idle, busy, failed, end: [shownPage(), visible(document.querySelector('.bottom-dock')), document.activeElement.id, calls('gateway.start').length, kept.hermesOnboardingCompleted] };`);
    assert.deepEqual([seen.idle.need, seen.idle.button, seen.idle.main], ['Hermes is on this Mac, but not running.', 'Start Hermes', true]);
    assert.deepEqual([seen.busy[0].need, seen.busy[0].busy, seen.busy[1], seen.busy[2]], ['Starting Hermes. This can take a moment.', true, 'Starting Hermes. This can take a moment.', 'true']);
    assert.match(seen.failed[0].need, /did not start/);
    assert.deepEqual(seen.failed.slice(1), ['start', 'agents', true, null, 1]);
    assert.deepEqual(seen.end, ['chat', true, 'promptInput', 2, true]);
  });

  test('Agents without Hermes: what agents do, the way to Hermes, and "look again" says how it went', async () => {
    const seen = await run({}, `
      await open();
      await demoClick(first('agents'));
      await until('the end', () => flow().hidden);
      await wait(50);
      const page = document.getElementById('agentsIntro');
      const shown = () => [visible(page), visible(document.querySelector('.bottom-dock')), visible(document.getElementById('startupScreen')), visible(document.getElementById('connectPanel'))];
      const intro = [shown(), page.querySelector('h1').textContent, document.activeElement.id, document.getElementById('appScroll').scrollTop];
      await demoClick(page.querySelector('[data-intro="get"]'));
      const links = calls('shell.openExternal');
      const look = () => page.querySelector('[data-intro="look"]');
      look().focus();
      await demoPress('Enter');
      await until('the answer', () => /still not there/.test(page.textContent));
      const failed = [shown(), document.activeElement.dataset.intro, calls('gateway.start').length];
      Object.assign(world.hermes, { ok: true, state: 'ready', ready: true, profiles: ['ada'] });
      await demoClick(look());
      await until('the agents', () => page.hidden);
      await wait(300);
      return { intro, links, failed, end: shown() };`);
    assert.deepEqual(seen.intro, [[true, false, false, false], 'Agents that do things for you', 'agentsIntroTitle', 0]);
    assert.deepEqual(seen.links, [{ url: HERMES_PAGE }]);
    assert.deepEqual(seen.failed, [[true, false, false, false], 'look', 0], 'nothing is started that is not there');
    assert.deepEqual(seen.end, [false, true, false, false]);
  });

  test('who knows Capiz never sees the new screen; a Hermes that does not answer keeps its error and its buttons', async () => {
    const known = { hermesOnboardingCompleted: true, hermesBrowserSettings: { colorMode: 'dark', appearanceTheme: 'studio', fontProfile: 'studio' } };
    const look = `
      await boot();
      await wait(300);
      return [!flow() || flow().hidden, visible(document.getElementById('agentsIntro')), visible(document.getElementById('startupScreen')), visible(document.getElementById('startupTestConnectionButton')) || visible(document.getElementById('startupConnectButton')), kept.hermesBrowserSettings.colorMode, calls('setup.get').length];`;
    const [connected, silent, stopped, without] = await Promise.all([
      run({ hermes: HERMES, kept: known }, look), run({ hermes: { ok: false, state: 'stopped' }, kept: { ...known, hermesDesktopRosterUrl: { url: 'http://127.0.0.1:1', cachedAt: 1 } } }, look),
      run({ hermes: { ok: false, state: 'stopped', bundledEngineAvailable: true }, kept: known }, look), run({ kept: known }, look)]);
    assert.deepEqual(connected.slice(0, 5), [true, false, false, false, 'dark']);
    assert.deepEqual(silent.slice(0, 5), [true, false, true, true, 'dark']);
    assert.deepEqual(stopped.slice(0, 5), [true, false, true, true, 'dark']);
    assert.deepEqual(without.slice(0, 5), [true, true, false, false, 'dark']);
  });

  test('"Skip setup" opens Chat on a Mac without Hermes, and Agents where it is', async () => {
    const skip_ = `
      await boot(); await still();
      await demoClick(flow().querySelector('[data-onboarding-skip-setup]'));
      await until('the end', () => flow().hidden);
      await wait(100);
      return [shownPage(), visible(document.getElementById('agentsIntro')), document.activeElement.id === 'promptInput', calls('setup.start').length];`;
    const [without, there] = await Promise.all([run({ setup: states.nothing }, skip_), run({ hermes: HERMES, setup: states.nothing }, skip_)]);
    assert.deepEqual([without, there], [['local-chat', false, false, 0], ['chat', false, true, 0]]);
  });

  test('the language of the Mac is kept by "Get started", not by "Skip setup"; the button at the bottom changes it', async () => {
    const [kept, skipped] = await Promise.all([run({ language: 'de-DE', menu: 'es' }, `
      await open();
      await until('German', () => root.lang === 'de');
      const german = [kept.hermesBrowserLocale, first('language').textContent.trim(), first('language').getAttribute('aria-haspopup')];
      first('language').focus();
      await demoPress('Enter');
      await until('Spanish', () => root.lang === 'es');
      const [menu] = calls('menu.popup');
      return { german, menu: [menu.items.length, menu.items.filter((item) => item.checked).map((item) => item.id)], spanish: [kept.hermesBrowserLocale, first('language').textContent.trim(), document.activeElement.dataset.first, flow().dataset.step] };`),
    run({ language: 'de-DE' }, `
      await boot();
      await still();
      await demoClick(flow().querySelector('[data-onboarding-skip-setup]'));
      await until('the end', () => flow().hidden);
      return [root.lang, kept.hermesBrowserLocale ?? null, kept.hermesOnboardingCompleted];`)]);
    assert.equal(kept.german[0], 'de');
    assert.match(kept.german[1], /Deutsch$/);
    assert.equal(kept.german[2], 'menu');
    assert.ok(kept.menu[0] > 15);
    assert.deepEqual(kept.menu[1], ['de']);
    assert.equal(kept.spanish[0], 'es');
    assert.match(kept.spanish[1], /Español/);
    assert.deepEqual(kept.spanish.slice(2), ['language', 'start']);
    assert.deepEqual(skipped, ['en', null, true]);
  });

  test('"Choose theme and font" is a side branch: arrows turn its pages, and every way out comes back', async () => {
    const seen = await run({ hermes: HERMES }, `
      await open();
      const at = () => [flow().dataset.step, flow().querySelector('.onboarding-count').textContent];
      await demoClick(first('style'));
      const steps = [at()];
      for (let i = 0; i < 3; i += 1) { document.activeElement.blur(); flow().querySelector('.onboarding-title').focus(); await demoPress('ArrowRight'); steps.push(at()); }
      const last = flow().querySelector('[data-onboarding-next]').getAttribute('aria-label');
      await demoClick(flow().querySelector('[data-onboarding-next]'));
      const back = [flow().dataset.step, document.activeElement.dataset.first, kept.hermesOnboardingCompleted ?? null];
      await demoClick(first('style'));
      await demoClick(flow().querySelector('[data-onboarding-back]'));
      back.push(flow().dataset.step);
      await demoClick(first('style'));
      await demoClick(flow().querySelector('[data-onboarding-skip]'));
      back.push(flow().dataset.step);
      return { steps, last, back };`);
    assert.deepEqual(seen.steps, ['theme', 'font', 'style', 'layout'].map((step, i) => [step, `Step ${i + 1} of 4`]));
    assert.equal(seen.last, 'Done');
    assert.deepEqual(seen.back, ['start', 'style', null, 'start', 'start']);
  });

  test('opened again during a download: a button that is being pressed is not made anew, and the first screen still follows', async () => {
    const seen = await run({ setup: states.model }, `
      await boot(); await still();
      const news = (got) => setupSays({ ...states.model, job: { ...states.model.job, got, allGot: got } });
      const states = ${JSON.stringify({ model: states.model, ready: states.ready })};
      const begin = flow().querySelector('[data-onboarding-start]');
      news(2.2e9); await wait(30);
      const safe = [begin.isConnected];
      begin.click(); await until('the first screen', () => flow().dataset.step === 'start'); await still();
      const before = card('chat').need;
      await demoClick(first('style'));
      for (let i = 0; i < 3; i += 1) {
        const pressed = flow().querySelector('.onboarding-stage button, .onboarding-stage input, .onboarding-stage [data-radio-key]'), title = flow().querySelector('.onboarding-title');
        news(2.3e9 + i * 1e8); await wait(30);
        safe.push(Boolean(pressed) && pressed.isConnected && title.isConnected);
        await demoClick(flow().querySelector('[data-onboarding-next]'));
      }
      setupSays(states.ready);
      await demoClick(flow().querySelector('[data-onboarding-skip]'));
      await until('the first screen', () => flow().dataset.step === 'start');
      const after = card('chat').need;
      setupSays(states.model);
      return { safe, before, after, again: card('chat').need };`);
    assert.deepEqual(seen.safe, [true, true, true, true]);
    assert.deepEqual([seen.before, seen.after, seen.again], ['Capiz is setting it up.', 'Gemma 4 E4B is on this Mac.', 'Capiz is setting it up.']);
  });

  test('Hermes is found while another step is open: that step stays as it is, and the first screen knows it', async () => {
    const seen = await run({ setup: states.nothing }, `
      await open();
      await demoClick(first('chat')); await until('Chat', () => flow().hidden);
      const before = calls('gateway.discover').length;
      let answered; world.look = new Promise((done) => { answered = done; });
      document.getElementById('rerunOnboardingButton').click();
      await until('the welcome', () => !flow().hidden && flow().dataset.step === 'welcome'); await still();
      world.hermes = { ok: true, state: 'ready', profiles: ['ada'], bundledEngineAvailable: true };
      const begin = flow().querySelector('[data-onboarding-start]');
      const looks = calls('gateway.discover').length - before;
      answered(); await wait(100);
      const same = begin.isConnected;
      begin.click(); await until('the first screen', () => flow().dataset.step === 'start'); await still();
      return { looks, same, need: card('agents').need };`);
    assert.equal(seen.looks, 1);
    assert.equal(seen.same, true);
    assert.doesNotMatch(seen.need, /did not find it/);
  });

  test('it fits: cards side by side from 900 x 700, rows below that, down to the smallest window', async () => {
    const measure = `
      await open();
      const box = (node) => node.getBoundingClientRect();
      const names = ['agents', 'chat', 'code'];
      const boxes = names.map((name) => flow().querySelector('[data-first-card="' + name + '"]'));
      const cut = [...flow().querySelectorAll('.first-start *')].filter((node) => node.checkVisibility() && node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline').map((node) => node.className);
      const outside = names.concat('look', 'style', 'language', 'engines').filter((name) => { const { top, bottom, left, right } = box(name === 'engines' ? flow().querySelector('.first-start-look > span') : first(name)); return top < 52 || bottom > innerHeight || left < 0 || right > innerWidth; });
      const scroller = flow().querySelector('.first-start');
      return { rows: new Set(boxes.map((node) => Math.round(box(node).top))).size, cut, outside, scrolls: scroller.scrollHeight > scroller.clientHeight + 1, example: visible(boxes[0].querySelector('.first-start-example')), need: boxes.every((node) => visible(node.querySelector('.first-start-need'))), engines: visible(flow().querySelector('.first-start-look > span')) };`;
    const [small, low, edge, wide] = await Promise.all([[720, 520], [1240, 600], [900, 700], [1240, 820]].map(([width, height]) => run({ setup: states.nothing }, measure, { width, height })));
    for (const seen of [small, low]) assert.deepEqual(seen, { rows: 3, cut: [], outside: [], scrolls: false, example: false, need: true, engines: true });
    for (const seen of [edge, wide]) assert.deepEqual(seen, { rows: 1, cut: [], outside: [], scrolls: false, example: true, need: true, engines: true });
  });
});
