// Capiz › Code, the questions, the start page and set-up (builder B3): the rules that can go wrong. Looks are checked in the demo.
// node --test tests/code/web/view-b3.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = new URL('../../../Capiz/Web/studio/pages/code/', import.meta.url);
const asks = await import(new URL('asks-logic.mjs', page));
const start = await import(new URL('start-logic.mjs', page));
const askTexts = (await import(new URL('strings-asks.mjs', page))).default;
const startTexts = (await import(new URL('strings-start.mjs', page))).default;

test('every kind of tool has its own fixed texts', () => {
  const tools = { bash: 'command', eval: 'program', edit: 'edit', ast_edit: 'edit', write: 'write', browser: 'browser', task: 'helpers', web_search: 'search', mcp__notes_find: 'connected', something_new: 'other', '': 'other' };
  for (const [tool, family] of Object.entries(tools)) {
    assert.equal(asks.familyOf(tool), family, tool);
    for (const kind of ['asksMay_', 'asksWhat_', 'asksAll_', 'asksMeans_']) assert.ok(askTexts[kind + family], kind + family);
  }
});

test('beside a command: omp’s reason, the agent’s words and what else changes the command stay apart', () => {
  const of = (detail) => asks.besideCommand({ command: 'ls', detail });
  assert.deepEqual(of(' I want to see the files. '), { notice: '', words: 'I want to see the files.', more: '', folder: false });
  assert.deepEqual(of('Reason: it deletes files'), { notice: 'it deletes files', words: '', more: '', folder: false });
  assert.deepEqual(of('Reason: x\n{\n  "env" : {"PATH" : "/tmp"},\n  "i" : "Look around"\n}'), { notice: 'x', words: 'Look around', more: 'env:\n  PATH: /tmp', folder: false });
  // Arguments that can't be read any more are shown, never left out and never called its words.
  assert.deepEqual(of('{"env":{"PATH":"/t'), { notice: '', words: '', more: '{"env":{"PATH":"/t', folder: false });
  assert.deepEqual(asks.besideCommand({ command: 'ls' }), { notice: '', words: '', more: '', folder: false });
  assert.deepEqual(asks.besideCommand({ tool: 'browser', detail: 'open a page' }), { notice: '', words: '', more: '', folder: false });
});

test('what an approval is about comes from the tool and its arguments', () => {
  assert.deepEqual(asks.subjectOf({ tool: 'bash', command: 'rm -rf build' }), { family: 'command', tool: 'bash', file: '', files: 0, body: 'command', text: 'rm -rf build', diffs: [] });
  assert.equal(asks.subjectOf({ tool: 'bash', command: '' }).body, 'command');
  const edit = asks.subjectOf({ tool: 'edit', diffs: [{ path: 'a.js', text: '+x' }, { path: 'b.js', text: '-y' }] });
  assert.deepEqual([edit.body, edit.files, edit.file], ['diffs', 2, '']);
  assert.equal(asks.subjectOf({ tool: 'edit', diffs: [{ path: 'a.js', text: '+x' }] }).file, 'a.js');
  const write = asks.subjectOf({ tool: 'write', detail: 'File: a.txt\n\none\ntwo' });
  assert.deepEqual([write.file, write.text, write.body], ['a.txt', 'one\ntwo', 'lines']);
  // Arguments that were cut are no JSON any more: shown as they are, without a file name in the title.
  const cut = asks.subjectOf({ tool: 'write', detail: '{"path":"a.txt","more":true,"content":"one' });
  assert.deepEqual([cut.file, cut.text], ['', '{"path":"a.txt","more":true,"content":"one']);
  assert.equal(asks.subjectOf({ tool: 'browser' }).body, 'none');
});

test('a connected tool with a command and a folder: both are shown, and nothing is promised about the folder', () => {
  const ask = { tool: 'mcp__server_run', detail: '{\n  "command" : "rm -rf releases/old",\n  "cwd" : "/srv/shop",\n  "host" : "shop.example"\n}' };
  const subject = asks.subjectOf(ask);
  assert.deepEqual([subject.family, subject.body], ['connected', 'lines']);
  assert.equal(subject.text, 'command: rm -rf releases/old\ncwd: /srv/shop\nhost: shop.example');
  assert.deepEqual(asks.besideCommand(ask), { notice: '', words: '', more: '', folder: false });
});

test('arguments become lines a person can read', () => {
  assert.equal(asks.readableArguments('{"url":"https://a.b","wait":3,"full":false}'), 'url: https://a.b\nwait: 3\nfull: false');
  assert.equal(asks.readableArguments('{"tasks":[{"name":"Look","text":"a\\nb"}],"none":[]}'), 'tasks:\n  1.\n    name: Look\n    text:\n      a\n      b\nnone: –');
  assert.equal(asks.readableArguments('[1,2]'), '[1,2]');
  assert.equal(asks.readableArguments('Arguments:\n{\n  "product": "tea"\n}'), 'product: tea');
  assert.equal(asks.readableArguments('Origin: MCP server tool\nReason: new\nArguments:\n{ "product": "tea" }'), 'Origin: MCP server tool\nReason: new\nproduct: tea');
  assert.equal(asks.readableArguments('Arguments:\n{ "product": "t'), 'Arguments:\n{ "product": "t', 'what is not complete stays as it was written');
  assert.equal(asks.readableArguments(undefined), '');
});

test('a call inside another step never takes the text of that step for its own', () => {
  const nested = { tool: 'mcp__stock_count', detail: 'Arguments:\n{\n  "product": "tea"\n}', cut: false, inside: true, item: 'p' };
  assert.equal(asks.wholeAsk(nested, 'mcp__stock_count --product tea'), null);
});

test('the whole text replaces the beginning only when it goes on from it', () => {
  const command = { tool: 'bash', command: 'rm -rf bui', cut: true };
  assert.equal(asks.wholeAsk(command, 'rm -rf build && ls').command, 'rm -rf build && ls');
  assert.equal(asks.wholeAsk(command, 'ls'), null);
  assert.equal(asks.wholeAsk(command, ''), null);
  assert.equal(asks.wholeAsk(command, undefined), null);
  const more = asks.wholeAsk({ ...command, detail: 'Reason: it deletes\n{"env":{"A' }, '{\n  "command" : "rm -rf build",\n  "cwd" : "/x",\n  "env" : { "A" : "1" }\n}');
  assert.equal(more.command, 'rm -rf build');
  assert.deepEqual(asks.besideCommand(more), { notice: 'it deletes', words: '', more: 'cwd: /x\nenv:\n  A: 1', folder: true }, 'also the folder that omp does not use');
  assert.equal(asks.wholeAsk(command, '{ "command": "ls" }'), null);
  const write = { tool: 'write', detail: 'File: a.txt\n\none', cut: true };
  assert.equal(asks.subjectOf(asks.wholeAsk(write, 'File: a.txt\n\none\ntwo')).text, 'one\ntwo');
  assert.equal(asks.wholeAsk(write, 'File: b.txt\n\none\ntwo'), null);
  const edit = { tool: 'edit', cut: true, diffs: [{ path: 'a.js', text: '@@:find\nold' }, { path: 'b.js', text: '@@:find\nx\n@@:rep\ny' }] };
  const script = '@@:open a.js\n@@:find\nold\n@@:rep\nnew\n@@:open b.js\n@@:find\nx\n@@:rep\ny\n';
  assert.deepEqual(asks.wholeAsk(edit, script).diffs.map((file) => file.text), ['@@:find\nold\n@@:rep\nnew', '@@:find\nx\n@@:rep\ny']);
  assert.equal(asks.wholeAsk(edit, script.replace('old', 'other')), null);
  assert.equal(asks.wholeAsk(edit, script.split('@@:open b.js')[0]), null, 'a file is missing');
  const swap = { tool: 'edit', cut: true, diffs: [{ path: 'a.js', text: '-one\n+tw' }] };
  assert.equal(asks.wholeAsk(swap, '{ "path": "/p/a.js", "old_string": "one", "new_string": "two" }').diffs[0].text, '-one\n+two');
  assert.equal(asks.wholeAsk({ tool: 'browser', cut: true }, 'anything'), null);
});

test('files start open as long as all of it is short, the first one always', () => {
  assert.equal(asks.openFiles([12, 20, 8]), 3);
  assert.equal(asks.openFiles([12, 20, 9, 1]), 2);
  assert.equal(asks.openFiles([900, 1]), 1);
  assert.equal(asks.openFiles([]), 0);
});

test('omp’s edit script: shown as + and - only when all of it is understood', () => {
  assert.equal(asks.scriptToDiff('@@:open a.js\n@@:find\none\ntwo\nthree\n@@:rep\none\n2\nthree\n'), ' one\n-two\n+2\n three');
  assert.equal(asks.scriptToDiff('@@:find\nold\n@@:rep'), '-old');
  assert.equal(asks.scriptToDiff('@@:open a.js\n@@:before 3\nnew'), null);
  assert.equal(asks.scriptToDiff('@@:open a.js\n@@:find\nold'), null);
  assert.equal(asks.scriptToDiff('text\n@@:find\nold\n@@:rep\nnew'), null);
  assert.equal(asks.scriptToDiff('+new\n-old'), null);
  // A second file in the lines of the first one: nothing is left out, so the card shows them as they were written.
  assert.equal(asks.scriptToDiff('@@:find\na\n@@:rep\nb\n@@:open \u0301.zshrc\n@@:find\nc\n@@:rep\nd'), null);
  assert.deepEqual(asks.countLines('--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n+more'), { add: 2, del: 1 });
});

test('marks: hidden and misleading characters, not every foreign language', () => {
  const prose = (text) => asks.marked(text, { prose: true });
  assert.equal(prose('für – “Hallo” 日本語, привет').odd, 0);
  assert.deepEqual([prose('const \u0445x = 2').odd, prose('const \u0445x = 2').text], [1, 'const \u27e6\u0445 U+0445\u27e7x = 2']);
  assert.equal(prose('a\u202eb').odd, 1);
  assert.ok(asks.marked('https://ex\u0430mple.com').odd >= 1);
  assert.equal(asks.marked('für').parts.some((part) => part.odd), true);
  assert.equal(asks.marked('a\nb', { oneLine: true }).odd, 1);
  assert.deepEqual(asks.marked('src/app.js'), { parts: [{ text: 'src/app.js', odd: false }], text: 'src/app.js', odd: 0 });
});

test('folder, title and path', () => {
  assert.equal(asks.folderOf('.', '~/Projects/a'), '~/Projects/a');
  for (const none of [undefined, null, '', ' ']) assert.equal(asks.folderOf(none, '~/Projects/a'), '', 'a folder that nobody named is not guessed');
  assert.equal(asks.folderOf('./web', '~/Projects/a/'), '~/Projects/a/web');
  assert.equal(asks.folderOf('/tmp', '~/Projects/a'), '/tmp');
  assert.deepEqual(asks.titleParts(' Which way?\n\nSome more\nwords '), { head: 'Which way?', rest: 'Some more\nwords' });
  assert.deepEqual(['src/a.js', '.zshrc', '..', '/etc/hosts', '~/.zshrc', '', undefined].map(asks.isOutside), [false, false, false, true, true, false, false]);
  assert.equal(asks.shortPath('src/app.js'), 'src/app.js');
  assert.equal(asks.shortPath(`${'long/'.repeat(12)}app.js`), 'app.js');
});

test('a list with ticks is asked again after each click; only the same list goes on in the same card', () => {
  const options = [{ value: 'a', on: false }, { value: 'b', on: true }, { value: 'Done' }];
  const ask = { id: '1', session: 's', title: 'Which?', many: true, options };
  assert.deepEqual([asks.optionsOf(ask).marks.length, asks.optionsOf(ask).ends.length, asks.optionsOf(ask).picks.length], [2, 1, 0]);
  assert.equal(asks.optionsOf({ options }).picks.length, 3);
  assert.equal(asks.follows(ask, { ...ask, id: '2', options: options.map((option) => ({ ...option, on: option.value === 'Done' ? undefined : true })) }), true);
  assert.equal(asks.follows(ask, { ...ask, id: '2', title: 'Other?' }), false);
  assert.equal(asks.follows(ask, { ...ask, id: '2', session: 't' }), false);
  assert.equal(asks.follows(ask, { ...ask, id: '2', options: options.slice(1) }), false);
  assert.equal(asks.follows({ ...ask, many: false }, { ...ask, many: false }), false);
});

test('the oldest question is in front, the one on show stays there', () => {
  const list = [{ id: 'c', session: 's', at: 3 }, { id: 'x', session: 't', at: 0 }, { id: 'a', session: 's', at: 1 }, { id: 'b', session: 's', at: 2 }];
  assert.deepEqual(asks.inOrder(list, 's').others.map((ask) => ask.id), ['b', 'c']);
  assert.equal(asks.inOrder(list, 's').front.id, 'a');
  assert.equal(asks.inOrder(list, 's', 'c').front.id, 'c');
  assert.equal(asks.inOrder(list, 's', 'gone').front.id, 'a');
  assert.deepEqual(asks.inOrder(undefined, 's'), { front: null, others: [] });
});

test('the way back is never promised when there is no copy of exactly this request', () => {
  const items = [{ kind: 'user', request: 1 }, { kind: 'notice', request: 1, code: 'copy_failed' }, { kind: 'user', request: 2 }];
  assert.deepEqual(asks.knownCopy({ project: { copies: 'none' }, items, request: 2 }), { state: 'none' });
  assert.deepEqual(asks.knownCopy({ project: { copies: 'ok' }, items, request: 1 }), { state: 'none' });
  assert.equal(asks.knownCopy({ project: { copies: 'ok' }, items, request: 2 }), null);
  assert.deepEqual(asks.copyIn([{ request: 2, at: 5, undo: true }, { request: 1, at: 4 }], 2), { state: 'none' });
  assert.deepEqual(asks.copyIn([{ request: 2, at: 5 }], 2), { state: 'have', at: 5 });
  assert.deepEqual(asks.copyIn(undefined, 2), { state: 'none' });
});

test('time limit and double click', () => {
  assert.equal(asks.secondsLeft(undefined, 0), null);
  assert.equal(asks.secondsLeft(1500, 0), 2);
  assert.equal(asks.secondsLeft(1500, 9000), 0);
  assert.equal(asks.isTooSoon(1000, 1300), true);
  assert.equal(asks.isTooSoon(1000, 1500), false);
});

test('every reason of form.mjs has a text', () => {
  const source = readFileSync(new URL('form.mjs', page), 'utf8');
  const reasons = new Set([...source.matchAll(/wrong\('(\w+)'/g)].map((match) => match[1]));
  assert.ok(reasons.size >= 10);
  for (const why of reasons) assert.ok(askTexts[`asksFix_${why}`], why);
});

test('set-up: one picture for each state, with its error', () => {
  const at = (step, more) => start.setupScreen({ ui: { setup: { step, done: [] } }, omp: {}, omlx: {}, prefs: {}, ...more });
  assert.equal(at('omp', { omp: { state: 'none' } }).id, 'omp-get');
  assert.deepEqual(at('omp', { omp: { state: 'downloading', got: 50, size: 200 } }), { id: 'omp-load', error: '', share: 0.25 });
  assert.equal(at('omp', { omp: { state: 'checking' } }).id, 'omp-check');
  assert.deepEqual(at('omp', { omp: { state: 'failed', error: 'no_space' } }), { id: 'omp-failed', error: 'no_space', share: 0 });
  assert.equal(at('omlx', { omlx: { state: 'unknown' } }).id, 'omlx-look');
  assert.equal(at('omlx', { omlx: { state: 'off' } }).error, 'omlx_off');
  assert.equal(at('omlx', { omlx: { state: 'off', error: 'omlx_other' } }).error, 'omlx_other');
  assert.equal(at('omlx', { omlx: { state: 'missing' } }).error, 'omlx_missing');
  assert.deepEqual([at('key', { omlx: { state: 'needs-key' } }).error, at('key', { omlx: { state: 'bad-key' } }).error], ['', 'bad_key']);
  assert.equal(at('model', { omlx: { state: 'ready', models: [] } }).id, 'model-none');
  assert.equal(at('model', { omlx: { state: 'ready', models: [{ id: 'a' }] }, prefs: { model: 'gone' } }).error, 'no_model');
  assert.equal(at('model', { omlx: { state: 'ready', models: [{ id: 'a' }] } }).error, '');
  assert.equal(start.isOnlyUpdate({ step: 'omp' }, { state: 'downloading', version: '1' }), true);
  assert.equal(start.isOnlyUpdate({ step: 'omp' }, { state: 'downloading' }), false);
  for (const step of ['omp', 'omlx', 'key', 'model']) assert.ok(startTexts[`startStep_${step}`]);
});

test('set-up: when Capiz brings what is missing itself, and when the steps are right', () => {
  const MAC = JSON.parse(readFileSync(new URL('../../setup/contract/states.json', import.meta.url), 'utf8'));
  const step = (id) => ({ step: id, done: [] });
  const omp = { state: 'ready', version: '1' }, none = { state: 'none' }, off = { state: 'off', error: 'omlx_off', own: true }, gone = { state: 'missing', error: 'omlx_missing' };
  const shows = (mac, id, more = {}) => Boolean(start.sharedState({ mac, setup: step(id), omp: id === 'omp' ? none : omp, omlx: gone, ...more }));
  const of = (name, set) => ({ ...structuredClone(MAC[name]), ...set });

  // No state of the set-up, nothing missing, or the app: the steps, whatever is missing.
  assert.equal(shows(null, 'omp'), false);
  assert.equal(start.sharedState({ mac: MAC.nothing, setup: null }), null);
  for (const id of ['omp', 'omlx', 'key', 'model']) assert.equal(shows(MAC.app, id), false, id);
  assert.equal(shows(MAC.app, 'key', { instead: true }), true);
  // Nobody has the app. But one that answers all the same, started by hand, is used like today, and first Capiz looks for it.
  assert.equal(shows(MAC.nothing, 'omp'), true);
  assert.equal(shows(MAC.nothing, 'omlx'), true);
  assert.equal(shows(MAC['too-old'], 'omlx'), true, 'it says why nothing can be set up');
  for (const state of ['ready', 'needs-key', 'bad-key']) assert.equal(shows(MAC.nothing, 'key', { omlx: { state } }), false, state);
  assert.equal(shows(MAC.nothing, 'omlx', { omlx: { state: 'searching' } }), false);
  // Whoever looks for an oMLX of his own gets the steps, with the port, also on a Mac where Capiz can't set up its own.
  const seeks = (name, id, more = {}) => { const facts = { mac: MAC[name], setup: step(id), omp: id === 'omp' ? none : omp, omlx: gone, instead: false, ...more }; return [Boolean(start.sharedState(facts)), start.shownStep(facts)]; };
  for (const name of ['nothing', 'too-old']) for (const id of ['omp', 'omlx']) assert.deepEqual(seeks(name, id), [false, 'omlx'], `${name} ${id}`);
  assert.deepEqual(seeks('nothing', 'omp', { omlx: { state: 'ready' } }), [false, 'omp'], 'it is found: on with what is missing');
  assert.deepEqual(seeks('nothing', 'omp', { omp: { state: 'downloading' } }), [false, 'omp']);
  assert.deepEqual([seeks('app', 'omp'), seeks('nothing', 'omp', { instead: true }), seeks('nothing', 'omp', { instead: null })], [[false, 'omp'], [true, 'omp'], [true, 'omp']]);
  // Its own: every set-up that is going on or rests, and whatever is still missing.
  for (const name of ['engine', 'model-checking', 'starting', 'waiting', 'stopped', 'no-space', 'start-failed', 'code-omp', 'ready-omp-failed']) assert.equal(shows(MAC[name], 'omp', { omlx: { state: 'missing', own: true } }), true, name);
  assert.equal(shows(of('ready', { omp: false }), 'omp'), true);
  assert.equal(shows(MAC.broken, 'omlx', { omlx: off }), true);
  // All of it is here: the engine only has to start, also while one more model is loaded, and also on a macOS that is too new for a download.
  for (const name of ['ready', 'ready-another', 'newer-engine']) assert.equal(shows(MAC[name], 'omlx', { omlx: off }), false, name);
  assert.equal(shows(of('ready', { mac: { ...MAC.ready.mac, system: '28.0', problem: 'system' } }), 'omlx', { omlx: off }), false);

  assert.equal(shows(of('ready', { omp: false, mac: { ...MAC.ready.mac, system: '14.6', problem: 'system' } }), 'omp', { omlx: off }), true, 'only oh-my-pi is missing, and that can be got');
  // The app is the one that answers: a job for Capiz's own is shown only where it does not, or where it has no model. And one can go back to the app.
  const app = (omlx, more) => shows(MAC['app-gets-own'], 'omlx', { omlx, ...more });
  for (const state of ['off', 'missing', 'needs-key', 'bad-key']) assert.deepEqual([app({ state }), app({ state }, { instead: false })], [true, false], state);
  for (const state of ['searching', 'unknown', 'loading']) assert.equal(app({ state }), false, state);
  assert.deepEqual([app({ state: 'ready', models: [{ id: 'a' }] }), app({ state: 'ready', models: [] })], [false, true]);

  // oh-my-pi that is loaded without a job shows how far it is, and one that GitHub no longer has keeps its way out.
  assert.equal(shows(MAC.nothing, 'omp', { omp: { state: 'downloading' } }), false);
  assert.equal(shows(MAC['code-omp'], 'omp', { omp: { state: 'downloading' } }), true);
  const failed = of('code-omp', { job: { ...MAC['code-omp'].job, state: 'failed', error: 'omp_failed' } });
  assert.equal(shows(failed, 'omp', { omp: { state: 'failed', error: 'github_busy' } }), true);
  assert.equal(shows(failed, 'omp', { omp: { state: 'failed', error: 'gone' } }), false);
  assert.equal(start.sharedState({ mac: { ...failed, omp: true }, setup: step('omlx'), omp, omlx: gone }).job.state, 'stopped', 'it is here now: go on');

  assert.deepEqual([start.mayHaveOwn(MAC.app), start.mayHaveOwn(MAC['too-old']), start.mayHaveOwn(MAC.ready), start.mayHaveOwn(null), start.mayHaveOwn(of('app-gets-own', { mac: { ...MAC.app.mac, problem: 'system' } }))], [true, false, false, false, true]);
});

test('set-up: the own engine is started again and never asks for a key', () => {
  const at = (id, omlx, own) => start.setupScreen({ ui: { setup: { step: id, done: [] } }, omlx }, own).id;
  for (const state of ['off', 'missing', 'needs-key', 'bad-key']) assert.equal(at('omlx', { state, own: true }), 'own-off', state);
  assert.equal(at('omlx', { state: 'searching', own: true }), 'own-look');
  assert.equal(at('key', { state: 'needs-key' }, true), 'own-look', 'what was found before it was chosen belongs to the app');
  assert.equal(at('key', { state: 'needs-key' }), 'key');
});

test('the scenes have the shape of the contract', async () => {
  const { macState, macJob } = await import('./demo/samples.mjs');
  const MAC = JSON.parse(readFileSync(new URL('../../setup/contract/states.json', import.meta.url), 'utf8'));
  const keys = (value) => Object.keys(value).sort();
  assert.deepEqual([keys(macState()), keys(macState().engine), keys(macState().models[0])], [keys(MAC.nothing), keys(MAC.nothing.engine), keys(MAC.nothing.models[0])]);
  assert.deepEqual(keys(macJob()), keys(MAC['code-omp'].job));
});

test('model, port and key', () => {
  const models = [{ id: 'a' }, { id: 'b', loaded: true }];
  assert.equal(start.firstModel(models).id, 'b');
  assert.equal(start.firstModel(models, 'a').id, 'a');
  assert.equal(start.firstModel([]), null);
  assert.deepEqual(['8000', ' 1 ', '65535'].map(start.portOf), [8000, 1, 65535]);
  for (const text of ['', '0', '65536', '80a', '-1', '1.5', '123456']) assert.equal(start.portOf(text), null, text);
  assert.equal(start.keyOf('  sk-12 '), 'sk-12');
  for (const text of ['', '   ', 'sk-1 2', 'käse', 'a\nb', 'x'.repeat(513)]) assert.equal(start.keyOf(text), null);
  assert.equal(start.shareOf({ got: 9, size: 0 }), 0);
  assert.equal(start.shareOf({ got: 9, size: 5 }), 1);
});

test('projects: last used first, a waiting conversation opens first, marks', () => {
  const projects = [{ id: 'a', name: 'Alpha', place: '~/a', updated: 1 }, { id: 'b', name: 'Beta', place: '~/b', updated: 3 }, { id: 'c', name: 'Gamma', place: '~/c', updated: 2 }];
  const sessions = [
    { id: '1', project: 'a', phase: 'idle', asks: 0, updated: 9 }, { id: '2', project: 'a', phase: 'waiting', asks: 1, updated: 1 },
    { id: '3', project: 'b', phase: 'working', asks: 0, updated: 1 }, { id: '4', project: 'gone', phase: 'idle', asks: 0, updated: 1 },
  ];
  const cards = start.projectCards(projects, sessions);
  assert.deepEqual(cards.map((card) => [card.project.id, card.mark]), [['b', 'working'], ['c', ''], ['a', 'waiting']]);
  assert.equal(cards[2].next.id, '2');
  assert.equal(cards[1].next, null);
  assert.deepEqual(start.findCards(cards, ' GAM ').map((card) => card.project.id), ['c']);
  assert.equal(start.findCards(cards, '').length, 3);
  const many = Array.from({ length: 10000 }, (_, i) => ({ id: `s${i}`, project: `p${i % 200}`, phase: 'idle', asks: 0, updated: i }));
  const from = performance.now();
  start.projectCards(Array.from({ length: 200 }, (_, i) => ({ id: `p${i}`, name: 'x', place: 'y', updated: i })), many);
  assert.ok(performance.now() - from < 500);
});

test('a cover is always the same for the same project and has no broken numbers', () => {
  assert.deepEqual(start.coverOf('one'), start.coverOf('one'));
  assert.notDeepEqual(start.coverOf('one').lines, start.coverOf('two').lines);
  for (const seed of ['', 'a', 'expense-tracker', '日本語']) {
    const { lines } = start.coverOf(seed);
    assert.equal(lines.length, 8);
    assert.ok(lines.every((line) => /^(M[\d.]+ [\d.]+L[\d.]+ [\d.]+)*$/.test(line)), seed);
    assert.ok(lines.filter(Boolean).length > 5);
  }
});
