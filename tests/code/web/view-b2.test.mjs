// The composer's decisions (Capiz/Web/studio/pages/code/composer-logic.mjs): where Return sends a message, what stands in the
// way, what "/" finds, what fits, and that no typed word gets lost. Run: node --test tests/code/web/view-b2.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as logic from '../../../Capiz/Web/studio/pages/code/composer-logic.mjs';
import strings from '../../../Capiz/Web/studio/pages/code/strings-composer.mjs';
import pageStrings from '../../../Capiz/Web/studio/pages/code/strings-page.mjs';

const PHASES = ['asleep', 'idle', 'starting', 'saving', 'working', 'waiting', 'stopping', 'wrapping', 'restoring', 'broken'];
const decide = (set) => logic.decide({ phase: 'idle', text: 'Make it blue', ...set });
const seer = { id: 'a', name: 'A', sees: true, loaded: true, thinking: ['auto', 'off', 'low', 'high'] };

test('Return: a message goes out, waits or is held back, by phase', () => {
  const got = Object.fromEntries(PHASES.map((phase) => { const { kind, when, why } = decide({ phase }); return [phase, when || why || kind]; }));
  assert.deepEqual(got, { asleep: 'after', idle: 'after', starting: 'after', saving: 'saving', working: 'after', waiting: 'after', stopping: 'stopping', wrapping: 'after', restoring: 'restoring', broken: 'broken' });
  assert.deepEqual(decide({ phase: 'working', when: 'now' }), { kind: 'send', when: 'now' });
  assert.deepEqual(decide({ phase: 'idle', when: 'now' }), { kind: 'send', when: 'after' }, '"now" is only for a running request');
  assert.equal(decide({ phase: 'working', when: 'side' }).kind, 'aside');
  assert.equal(decide({ phase: 'idle', when: 'side' }).kind, 'send', 'a choice made while it worked must not turn the next request into a question');
});

test('Return: nothing, blocked, too long', () => {
  assert.equal(decide({ text: ' \n ' }).kind, 'none');
  assert.equal(decide({ text: '', point: true }).kind, 'none', 'a pointed part alone is no request');
  assert.equal(decide({ text: '', pictures: 1 }).kind, 'send');
  assert.equal(decide({ text: '', files: 1 }).kind, 'send');
  assert.deepEqual(decide({ blocked: true }), { kind: 'hold', why: 'blocked' });
  assert.equal(decide({ text: 'x'.repeat(logic.LIMITS.text) }).kind, 'send');
  assert.equal(decide({ text: 'x'.repeat(logic.LIMITS.text + 1) }).why, 'long');
});

test('Return: until it is done, and on the side', () => {
  assert.equal(decide({ goal: true }).kind, 'goal');
  assert.equal(decide({ goal: true, phase: 'working' }).why, 'goalLater');
  assert.equal(decide({ goal: true, text: '', files: 1 }).why, 'goalWords');
  assert.equal(decide({ goal: true, pictures: 1 }).why, 'goalPicture');
  assert.equal(decide({ goal: true, point: true }).why, 'goalPicture');
  assert.equal(decide({ goal: true, text: 'x'.repeat(8001) }).why, 'long');
  assert.equal(decide({ side: true }).kind, 'aside');
  assert.equal(decide({ side: true, text: '', pictures: 1 }).why, 'question');
  assert.equal(decide({ side: true, phase: 'restoring' }).why, 'restoring');
});

test('every reason to hold back has a text', () => {
  for (const why of ['saving', 'stopping', 'restoring', 'question', 'long', 'early', 'later', 'goalLater', 'goalWords', 'goalPicture']) assert.ok(strings[`composerHold_${why}`], why);
  for (const problem of ['many', 'kind', 'big', 'all']) assert.ok(strings[`composerPicture_${problem}`], problem);
});

test('the words: files behind them, nothing lost, nothing twice', () => {
  assert.equal(logic.messageText(' Use these ', [{ path: '/a b/1.png' }, { path: '/c.txt' }], 'Files:'), 'Use these\n\nFiles:\n/a b/1.png\n/c.txt');
  assert.equal(logic.messageText('', [{ path: '/c.txt' }], 'Files:'), 'Files:\n/c.txt');
  assert.equal(logic.messageText('Only words'), 'Only words');
  assert.equal(logic.restAfter('Make it blue', 'Make it blue'), '');
  assert.equal(logic.restAfter('Make it blue and big', 'Make it blue'), 'and big');
  assert.equal(logic.restAfter('Something else', 'Make it blue'), 'Something else', 'changed while it was being sent: stays');
  assert.equal(logic.joinTexts(['one', '', ' two '], 'three'), 'one\n\ntwo\n\nthree');
});

test('a text from another part of the page never replaces typed words', () => {
  assert.equal(logic.placeText('', 'An idea'), 'An idea');
  assert.equal(logic.placeText('An idea', 'Another', { earlier: 'An idea' }), 'Another');
  assert.equal(logic.placeText('My words', 'An idea'), 'My words\n\nAn idea');
  assert.equal(logic.placeText('An idea', 'Another', { earlier: 'An idea', append: true }), 'An idea\n\nAnother');
});

test('what stands in the way: the most important one, and only real ones stop', () => {
  const ready = { omp: { state: 'ready' }, omlx: { state: 'ready', models: [seer] }, model: seer, wanted: 'a', project: { id: 'p' }, session: { phase: 'idle' } };
  const see = (set) => { const got = logic.obstacle({ ...ready, ...set }); return got && [got.code || got.key, got.action, got.stops]; };
  assert.equal(see({}), null);
  assert.deepEqual(see({ project: { missing: true }, setup: { step: 'omp' } }), ['folder_gone', 'projects', true]);
  assert.deepEqual(see({ setup: { step: 'omp' }, omp: { state: 'none' } }), ['no_omp', 'download', true]);
  assert.deepEqual(see({ setup: { step: 'omp' }, omp: { state: 'downloading' } }), ['composerOmpComing', 'setup', true]);
  assert.deepEqual(see({ setup: { step: 'omlx' }, omlx: { state: 'searching' } }), ['composerOmlxLooking', '', true]);
  assert.deepEqual(see({ setup: { step: 'omlx' }, omlx: { state: 'off' } }), ['omlx_off', 'find', true]);
  assert.deepEqual(see({ setup: { step: 'omlx' }, omlx: { state: 'missing' } }), ['omlx_missing', 'find', true]);
  assert.deepEqual(see({ setup: { step: 'key' }, omlx: { state: 'needs-key' } }), ['needs_key', 'setup', true]);
  assert.deepEqual(see({ setup: { step: 'key' }, omlx: { state: 'bad-key' } }), ['bad_key', 'setup', true]);
  assert.deepEqual(see({ session: { phase: 'broken', error: 'start_failed' } }), ['start_failed', 'retry', true]);
  assert.deepEqual(see({ omlx: { state: 'ready', models: [] }, model: null }), ['composerNoModels', 'find', true]);
  // Capiz's own oMLX: never the app, its key or its list of models.
  const own = (state, more) => ({ omlx: { state, own: true, models: [], ...more } });
  assert.deepEqual(see({ setup: { step: 'omlx' }, ...own('searching') }), ['composerOwnStarting', '', true]);
  assert.deepEqual(see({ setup: { step: 'omlx' }, ...own('off', { error: 'omlx_off' }) }), ['omlx_off', 'find', true]);
  assert.deepEqual(see({ setup: { step: 'omlx' }, ...own('missing') }), ['composerOwnComing', 'setup', true]);
  assert.deepEqual(see({ setup: { step: 'model' }, ...own('ready'), model: null }), ['composerOwnComing', 'setup', true]);
  assert.deepEqual(see({ model: null }), ['no_model', 'model', true]);
  assert.deepEqual(see({ model: null, wanted: '' }), ['composerPickModel', 'model', true]);
  assert.deepEqual(see({ model: { ...seer, sees: false }, pictures: 1 }), ['composerBlind', 'model', true]);
  assert.deepEqual(see({ omlx: { state: 'ready', models: [seer], error: 'no_memory' } }), ['no_memory', 'model', false]);
  assert.deepEqual(see({ busy: { id: 'x' } }), ['composerOther', 'other', false]);
  assert.deepEqual(see({ percent: 95 }), ['composerFull', 'tidy', false]);
  assert.deepEqual(see({ percent: 95, tidying: true }), ['composerTidying', '', false]);
});

test('every obstacle and every button that helps has its text', () => {
  for (const code of ['no_omp', 'gone', 'needs_key', 'bad_key', 'omlx_missing', 'omlx_off', 'omlx_other', 'no_model', 'no_memory', 'busy', 'folder_gone', 'folder_denied', 'other_running', 'start_failed', 'stopped_itself', 'was_closed', 'model_error', 'offline']) {
    assert.ok(pageStrings[`error_${code}`], code);
    assert.ok(logic.helpFor(code), code);
  }
  assert.equal(logic.helpFor('not_now'), '');
  assert.equal(logic.helpFor('constructor') || '', '', 'a code from outside must not find something of the language itself');
  for (const key of ['composerOmpComing', 'composerOwnStarting', 'composerOwnComing', 'composerOmlxLooking', 'composerNoModels', 'composerPickModel', 'composerBlind', 'composerOther', 'composerOtherNameless', 'composerFull', 'composerTidying']) assert.ok(strings[key], key);
});

test('another conversation at work in the same project', () => {
  const sessions = [{ id: '1', project: 'p', phase: 'working' }, { id: '2', project: 'q', phase: 'working' }, { id: '3', project: 'p', phase: 'idle' }];
  assert.equal(logic.otherAtWork(sessions, 'p', '1'), null);
  assert.equal(logic.otherAtWork(sessions, 'p', '3').id, '1');
});

test('"/": what is being typed', () => {
  assert.deepEqual(logic.readSlash('/'), { command: '', word: '' });
  assert.deepEqual(logic.readSlash('/Pl'), { command: '', word: 'pl' });
  assert.deepEqual(logic.readSlash('/mcp li'), { command: 'mcp', word: 'li' });
  for (const text of ['', 'a /plan', '/plan the whole thing', '/usr/bin is\na path']) assert.equal(logic.readSlash(text), null, text);
});

test('"/": the list, with a word and without', () => {
  const commands = [
    { name: 'skill:look', about: 'Make it look nicer', from: 'skill' }, { name: 'plan', about: 'omp’s own', from: 'builtin' }, { name: 'review', about: 'Look at the changes', from: 'builtin' },
    { name: 'deploy', about: 'Put it online', from: 'project' }, { name: 'mcp', about: 'Tools', from: 'builtin', subs: [{ name: 'list' }, { name: 'reload' }] },
  ];
  const names = (set) => logic.slashGroups({ commands, own: logic.OWN, ...set }).map((group) => group.rows.map((row) => row.name));
  assert.deepEqual(names({}), [['plan', 'goal', 'btw', 'compact'], ['skill:look']]);
  assert.deepEqual(names({ all: true }).flat().length, 8, 'the own "plan" stands for the command of the same name');
  assert.equal(logic.hiddenCommands(commands, logic.OWN), 3);
  assert.deepEqual(names({ word: 'look' }), [['skill:look', 'review']], 'the name counts more than the description');
  assert.deepEqual(names({ word: 'zzz' }), []);
  assert.deepEqual(names({ command: 'mcp', word: 'l' }), [['mcp list']]);
  assert.deepEqual(names({ command: 'mcp', word: 'list' }), [], 'typed out: the list goes away and Return sends');
  const off = logic.slashGroups({ commands, own: logic.OWN, busy: true })[0].rows.filter((row) => row.off).map((row) => row.name);
  assert.deepEqual(off, ['plan', 'goal', 'compact']);
});

test('"/": 10,000 commands are found quickly', () => {
  const commands = Array.from({ length: 10_000 }, (_, i) => ({ name: `skill:thing-${i}`, about: `Does thing ${i}`, from: 'skill' }));
  const start = performance.now();
  const [{ rows }] = logic.slashGroups({ commands, own: logic.OWN, word: 'thing' });
  assert.ok(rows.length <= 60);
  assert.ok(performance.now() - start < 200);
});

test('"/": the composer’s own commands, typed out by hand', () => {
  const own = (text) => { const got = logic.ownCommand(text); return got && [got.entry.name, got.rest]; };
  assert.deepEqual(own('/plan'), ['plan', '']);
  assert.deepEqual(own('/btw Where is\nit saved? '), ['btw', 'Where is\nit saved?']);
  assert.deepEqual(own('/compact'), ['compact', '']);
  for (const text of ['/compact keep the colours', '/planet', '/review', 'say /plan', '/', '/usr/plan']) assert.equal(own(text), null, text);
});

test('"/": a chosen command keeps what was written', () => {
  assert.equal(logic.withCommand('/rev', 'review'), '/review ');
  assert.equal(logic.withCommand('the new colours', 'review'), '/review the new colours');
  assert.equal(logic.withCommand('/deploy the new colours', 'review'), '/review the new colours');
});

test('pictures: number, kind and size', () => {
  const png = (size = 1000) => ({ mime: 'image/png', size });
  assert.equal(logic.pictureProblem([], png()), '');
  assert.equal(logic.pictureProblem([], { mime: 'image/svg+xml', size: 10 }), 'kind');
  assert.equal(logic.pictureProblem([], png(logic.LIMITS.pictureBytes + 1)), 'big');
  assert.equal(logic.pictureProblem(Array(6).fill(png()), png()), 'many');
  assert.equal(logic.pictureProblem(Array(5).fill(png(7.5 * 1024 * 1024)), png()), 'all');
  for (const text of ['a', 'ab', 'abc', 'abcd']) assert.equal(logic.base64Size(Buffer.from(text).toString('base64')), text.length);
});

test('model: levels in their order, and the level that stays', () => {
  assert.deepEqual(logic.levelsOf({ thinking: ['high', 'off', 'auto'] }), ['auto', 'off', 'high']);
  assert.deepEqual(logic.levelsOf({ thinking: ['off'] }), []);
  assert.deepEqual(logic.levelsOf(null), []);
  assert.equal(logic.levelFor(seer, 'high'), 'high');
  assert.equal(logic.levelFor(seer, 'max'), 'auto');
  assert.equal(logic.levelFor({ thinking: ['low', 'high'] }, 'max'), 'low');
  assert.equal(logic.levelFor({}, 'max'), 'max');
  assert.equal(logic.roomLeft({ percent: 37.6 }), 62);
  assert.equal(logic.roomLeft({ percent: 130 }), 0);
  assert.equal(logic.roomLeft({}), null);
});
