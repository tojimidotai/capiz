// What the rest of Capiz's page does for the Code section: drops on its message box (sidepanel.js). The functions are taken out
// of the real file and run with stand-ins, as in tests/stage3/s3-core2.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../steerfix/tests/extract.mjs';
import { studioCleanStagedItems, studioDropRefusalText } from '../../../Capiz/Web/lib/common.mjs';

const FUNCS = ['studioBase64Bytes', 'studioReadStaged', 'studioDropInto', 'studioDropIntoCode', 'studioDropFilesIntoCode', 'studioHandleDropFiles', 'studioDropText'];
const CODE = `const STUDIO_FREE_PAGES = ['code', 'local-chat'];\n${extractFunctions(readSidepanel(), FUNCS)}\nglobalThis.api = { ${FUNCS.join(', ')} };`;

function shell({ box = 'code' } = {}) {
  const log = { drops: [], toasts: [], chat: 0 };
  const node = { dispatchEvent(event) { log.drops.push([event.type, event.detail]); return true; } };
  const context = vm.createContext({
    CustomEvent, File, atob, Uint8Array, Date, studioCleanStagedItems, studioDropRefusalText, activeGroupProjection: { roomId: 'r' }, studioComposerDropKey: null,
    document: { querySelector: (selector) => (box && selector === `[data-hs-drop="${box}"]` ? node : null) },
    nativeCall: async (_name, { id }) => (id === 'pic-1' ? { base64: btoa('picture') } : null),
    studioT: (key) => key, studioCoreKey: (_prefix, key) => key, studioToast: (toast) => log.toasts.push(toast),
    studioStageFiles: async () => { log.chat += 1; return { ok: true }; }, studioInsertTextAtCaret: () => { log.chat += 1; return true; }, studioAddLink: () => { log.chat += 1; return { ok: true }; },
  });
  vm.runInContext(CODE, context);
  return { api: context.api, log };
}
const FILE = { path: '/Users/x/list.csv', name: 'list.csv', size: 12, image: false };

test('files for the Code section go there with their place, and into no chat', async () => {
  const { api, log } = shell();
  assert.deepEqual({ ...await api.studioHandleDropFiles({ target: { kind: 'code' }, files: [FILE], items: [] }) }, { ok: true, staged: 1 });
  const [[type, detail]] = log.drops;
  assert.equal(type, 'hs:drop');
  assert.deepEqual([detail.files[0].path, detail.pictures.length, log.chat, log.toasts.length], [FILE.path, 0, 0, 0]);
});

test('a picture without a file comes as a picture; what was refused is said', async () => {
  const { api, log } = shell();
  const items = [{ id: 'pic-1', name: 'photo.png', mime: 'image/png', size: 7, kind: 'image' }, { id: 'pic-2', name: 'gone.png', mime: 'image/png', size: 7, kind: 'image' }, { id: 'txt-1', name: 'a.txt', mime: 'text/plain', size: 1, kind: 'file' }];
  await api.studioHandleDropFiles({ target: { kind: 'code' }, items, refused: [{ name: 'Folder', reason: 'folder' }] });
  const { pictures } = log.drops[0][1];
  assert.deepEqual([pictures.length, pictures[0].name, pictures[0].type, await pictures[0].text()], [1, 'photo.png', 'image/png', 'picture']);
  assert.equal(log.toasts.length, 1);
  assert.equal((await shell({ box: '' }).api.studioHandleDropFiles({ target: { kind: 'code' }, files: [FILE] })).ok, false, 'no Code page, nothing taken');
});

test('text and links for the Code section stay text', () => {
  const { api, log } = shell();
  assert.equal(api.studioDropText({ kind: 'code' }, { url: 'https://example.com/a', text: '' }), true);
  assert.equal(api.studioDropText({ kind: 'code' }, { text: 'make it red' }), true);
  assert.equal(api.studioDropText({ kind: 'code' }, {}), false);
  assert.deepEqual([log.drops.map(([, detail]) => detail.text), log.chat], [['https://example.com/a', 'make it red'], 0]);
});

test('text for the Chat section goes into its own field, and into no chat of Hermes', () => {
  const { api, log } = shell({ box: 'local-chat' });
  assert.equal(api.studioDropText({ kind: 'local-chat' }, { text: 'and in short?' }), true);
  assert.equal(api.studioDropText({ kind: 'code' }, { text: 'x' }), false, 'Code is not there');
  assert.deepEqual([log.drops.map(([, detail]) => detail.text), log.chat], [['and in short?'], 0]);
});
