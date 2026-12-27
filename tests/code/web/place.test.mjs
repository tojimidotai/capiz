// Where the preview is: it gives way to everything that lies over it, also when that only touches an edge.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlace } from '../../../Capiz/Web/studio/pages/code/place.mjs';

function stage() {
  const sent = [];
  let over = null;                                                          // { left, top, right, bottom } of the thing above
  const box = { left: 854, top: 135, width: 410, height: 611 };
  const target = { isConnected: true, getBoundingClientRect: () => box, contains: (node) => node === target };
  const thing = { contains: () => false };
  class Watcher { observe() {} disconnect() {} }
  Object.assign(globalThis, {
    ResizeObserver: Watcher, MutationObserver: Watcher, addEventListener() {}, removeEventListener() {}, requestAnimationFrame: (run) => { run(); return 0; }, cancelAnimationFrame() {},
    getComputedStyle: () => ({ borderBottomLeftRadius: '12px' }),
    document: { body: {}, getElementById: () => null, elementFromPoint: (x, y) => (over && x >= over.left && x < over.right && y >= over.top && y < over.bottom ? thing : target) },
  });
  const place = createPlace({ place: async (next) => { sent.push(next); }, root: {} });
  place.set(target); place.show();
  return { place, sent, cover(next) { over = next; place.again(); return sent.at(-1).visible; } };
}

test('the preview fills its place and goes away for whatever lies over it', () => {
  const { place, sent, cover } = stage();
  try {
    assert.deepEqual(sent.at(-1), { x: 854, y: 135, w: 410, h: 611, radius: 12, visible: true });
    assert.equal(cover({ left: 574, top: 738, right: 994, bottom: 782 }), false, 'a message that covers only the lowest pixels');
    assert.equal(cover(null), true, 'and back');
    assert.equal(cover({ left: 848, top: 96, right: 857, bottom: 800 }), true, 'the divider reaches a little over it');
    assert.equal(cover({ left: 700, top: 100, right: 860, bottom: 300 }), false, 'a menu over the left edge');
    assert.equal(cover({ left: 0, top: 0, right: 2000, bottom: 2000 }), false, 'a dialog');
    assert.equal(cover({ left: 574, top: 750, right: 994, bottom: 790 }), true, 'below it');
    place.moving(true);
    assert.equal(sent.at(-1).visible, false, 'while the divider moves');
  } finally { place.hide(); }
  assert.equal(sent.at(-1).visible, false);
});
