// P-conn: tests for the original QR encoder (Web/studio/pages/connections/qr.mjs).
// Format and version bits against the published tables, Reed-Solomon against a known block, masks, capacity, and a
// full round trip through an independent reader written here (format bits from both copies, unmask, zig-zag read,
// de-interleave, RS syndromes = 0, byte-mode parse). The CoreImage check of rendered PNGs is separate
// (tests/stage2/conn/qrdecode/run.sh).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as qr from '../../../../Capiz/Web/studio/pages/connections/qr.mjs';

const bin = (value, width) => value.toString(2).padStart(width, '0');

test('format bits for level M match the published table (all 8 masks)', () => {
  const table = ['101010000010010', '101000100100101', '101111001111100', '101101101001011',
    '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
  for (let mask = 0; mask < 8; mask += 1) assert.equal(bin(qr.formatBits(mask), 15), table[mask], `mask ${mask}`);
  // Level L mask 4 (another row of the table, to prove the ECC bits are placed right)
  assert.equal(bin(qr.formatBits(4, 0b01), 15), '110011000101111');
});

test('version bits for versions 7-10 match the published table', () => {
  assert.equal(bin(qr.versionBits(7), 18), '000111110010010100');
  assert.equal(bin(qr.versionBits(8), 18), '001000010110111100');
  assert.equal(bin(qr.versionBits(9), 18), '001001101010011001');
  assert.equal(bin(qr.versionBits(10), 18), '001010010011010011');
});

test('Reed-Solomon: the known 1-M block gives the known 10 EC codewords', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(qr.rsEncode(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('Reed-Solomon generator: degree 7 coefficients (as exponents of alpha)', () => {
  // g(x) = x^7 + α^87 x^6 + α^229 x^5 + α^146 x^4 + α^149 x^3 + α^238 x^2 + α^102 x + α^21
  const expected = [87, 229, 146, 149, 238, 102, 21].map((e) => qr.gfPow2(e));
  assert.deepEqual(qr.rsGenerator(7), expected);
});

test('GF(256) multiply is commutative and has the right identities', () => {
  for (const [a, b] of [[2, 3], [87, 200], [255, 255], [1, 99], [0, 7]]) assert.equal(qr.gfMul(a, b), qr.gfMul(b, a));
  assert.equal(qr.gfMul(1, 173), 173);
  assert.equal(qr.gfMul(0, 173), 0);
  assert.equal(qr.gfPow2(255), 1);
  assert.equal(qr.gfMul(qr.gfPow2(100), qr.gfPow2(200)), qr.gfPow2(300));
});

test('capacity per version (byte mode, level M) and version choice', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(qr.byteCapacity), [14, 26, 42, 62, 84, 106, 122, 152, 180, 213]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(qr.totalCodewords), [26, 44, 70, 100, 134, 172, 196, 242, 292, 346]);
  assert.equal(qr.chooseVersion(14), 1);
  assert.equal(qr.chooseVersion(15), 2);
  assert.equal(qr.chooseVersion(213), 10);
  assert.equal(qr.chooseVersion(214), 0);
  assert.equal(qr.encodeQR('x'.repeat(214)), null);
  assert.equal(qr.chooseVersion(3, 7), 7);
});

test('mask predicates follow the standard formulas', () => {
  const cases = [[0, 0, 0, true], [0, 0, 1, false], [1, 1, 5, false], [1, 2, 5, true], [2, 4, 3, true], [2, 4, 4, false],
    [3, 1, 2, true], [3, 1, 1, false], [4, 0, 2, true], [4, 2, 0, false], [5, 6, 0, true], [5, 1, 1, false],
    [6, 1, 1, true], [6, 1, 5, false], [6, 2, 3, true], [7, 0, 0, true], [7, 1, 0, false]];
  for (const [mask, row, col, flips] of cases) assert.equal(qr.maskBit(mask, row, col), flips, `mask ${mask} (${row},${col})`);
});

test('the chosen mask has the lowest penalty of the eight', () => {
  for (const text of ['https://t.me/mock_household_bot?start=abc123', 'HELLO', 'x'.repeat(150)]) {
    const code = qr.encodeQR(text);
    const min = Math.min(...code.penalties);
    assert.equal(code.penalties[code.mask], min);
    assert.equal(code.penalties.filter((p) => Number.isFinite(p)).length, 8);
  }
});

test('penalty rules: an all-light grid scores runs, blocks and balance', () => {
  const size = 21;
  const score = qr.penalty(size, () => false);
  // N1: 42 lines × (3 + 16); N2: 400 blocks × 3; N4: 50% off → 100
  assert.equal(score, 42 * 19 + 400 * 3 + 100);
});

// ---------------------------------------------------------------------------------------------------------------
// An independent reader for the round trip

function readFormat(code) {
  const read = (copy) => {
    let bits = 0;
    for (let i = 0; i < 15; i += 1) {
      const [row, col] = qr.formatPositions(code.size, i)[copy];
      if (code.dark(row, col)) bits |= 1 << i;
    }
    return bits;
  };
  return [read(0), read(1)];
}

function readVersion(code) {
  const read = (copy) => {
    let bits = 0;
    for (let i = 0; i < 18; i += 1) {
      const [row, col] = qr.versionPositions(code.size, i)[copy];
      if (code.dark(row, col)) bits |= 1 << i;
    }
    return bits;
  };
  return [read(0), read(1)];
}

function syndromesZero(block) {
  // c(x) evaluated at α^0 … α^(ec−1) must be 0 for a valid RS codeword (highest power first).
  for (let i = 0; i < block.ec.length; i += 1) {
    const x = qr.gfPow2(i);
    let acc = 0;
    for (const value of [...block.data, ...block.ec]) acc = qr.gfMul(acc, x) ^ value;
    if (acc !== 0) return false;
  }
  return true;
}

const BLOCKS = { 1: [10, [[1, 16]]], 2: [16, [[1, 28]]], 3: [26, [[1, 44]]], 4: [18, [[2, 32]]], 5: [24, [[2, 43]]],
  6: [16, [[4, 27]]], 7: [18, [[4, 31]]], 8: [22, [[2, 38], [2, 39]]], 9: [22, [[3, 36], [2, 37]]], 10: [26, [[4, 43], [1, 44]]] };

function decode(code) {
  const [f1, f2] = readFormat(code);
  assert.equal(f1, f2, 'both format copies agree');
  let mask = -1;
  for (let m = 0; m < 8; m += 1) if (qr.formatBits(m) === f1) mask = m;
  assert.ok(mask >= 0, 'format bits name a level-M mask');
  if (code.version >= 7) {
    const [v1, v2] = readVersion(code);
    assert.equal(v1, qr.versionBits(code.version));
    assert.equal(v2, qr.versionBits(code.version));
  }
  assert.equal(code.dark(code.size - 8, 8), true, 'dark module');
  for (let i = 8; i < code.size - 8; i += 1) {
    assert.equal(code.dark(6, i), i % 2 === 0, `timing row at ${i}`);
    assert.equal(code.dark(i, 6), i % 2 === 0, `timing column at ${i}`);
  }
  const grid = { size: code.size, isFixed: (r, c) => code.functionModules[r * code.size + c] === 1 };
  const bits = qr.dataPositions(grid).map(([r, c]) => (code.dark(r, c) ? 1 : 0) ^ (qr.maskBit(mask, r, c) ? 1 : 0));
  const total = qr.totalCodewords(code.version);
  const words = [];
  for (let i = 0; i < total; i += 1) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i * 8 + j];
    words.push(byte);
  }
  const [ec, groups] = BLOCKS[code.version];
  const blocks = [];
  for (const [count, size] of groups) for (let n = 0; n < count; n += 1) blocks.push({ data: new Array(size), ec: new Array(ec) });
  let k = 0;
  const longest = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < longest; i += 1) for (const b of blocks) if (i < b.data.length) b.data[i] = words[k++];
  for (let i = 0; i < ec; i += 1) for (const b of blocks) b.ec[i] = words[k++];
  for (const b of blocks) assert.ok(syndromesZero(b), 'RS syndromes are zero');
  const data = blocks.flatMap((b) => b.data);
  const stream = data.flatMap((byte) => [7, 6, 5, 4, 3, 2, 1, 0].map((s) => (byte >>> s) & 1));
  let p = 0;
  const take = (n) => { let v = 0; for (let i = 0; i < n; i += 1) v = (v << 1) | stream[p++]; return v; };
  assert.equal(take(4), 0b0100, 'byte mode');
  const length = take(code.version <= 9 ? 8 : 16);
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) out[i] = take(8);
  return { mask, text: new TextDecoder().decode(out) };
}

test('round trip through an independent reader for every version 1-10 and forced masks', () => {
  const lengths = [1, 14, 15, 26, 40, 62, 84, 106, 122, 152, 180, 213];
  for (const n of lengths) {
    const text = Array.from({ length: n }, (_, i) => 'abcdefghijklmnopqrstuvwxyz0123456789/:?=&._-'[(i * 7 + n) % 44]).join('');
    const code = qr.encodeQR(text);
    assert.equal(code.version, qr.chooseVersion(n));
    assert.equal(code.size, qr.qrSize(code.version));
    assert.equal(decode(code).text, text, `length ${n}`);
  }
  for (let mask = 0; mask < 8; mask += 1) {
    const code = qr.encodeQR('https://t.me/mock_household_bot?start=tgp_0123456789abcdef', { mask });
    const result = decode(code);
    assert.equal(result.mask, mask);
    assert.equal(result.text, 'https://t.me/mock_household_bot?start=tgp_0123456789abcdef');
  }
  const unicode = qr.encodeQR('Grüße 👋');
  assert.equal(decode(unicode).text, 'Grüße 👋');
});

test('finder patterns and separators sit in the three corners', () => {
  const code = qr.encodeQR('finder check', { minVersion: 3 });
  const n = code.size;
  const finder = (top, left) => {
    for (let r = 0; r < 7; r += 1) for (let c = 0; c < 7; c += 1) {
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      assert.equal(code.dark(top + r, left + c), ring !== 2, `finder ${top},${left} at ${r},${c}`);
    }
  };
  finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
  for (let i = 0; i < 8; i += 1) {
    assert.equal(code.dark(7, i), false); assert.equal(code.dark(i, 7), false);
    assert.equal(code.dark(7, n - 1 - i), false); assert.equal(code.dark(n - 8, i), false);
  }
});

test('svg markup: generated geometry only, quiet zone and title sanitised', () => {
  const code = qr.encodeQR('hello');
  const svg = qr.qrSvgMarkup(code, { quiet: 4, title: 'Link <b>"x"</b>' });
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 29 29"/);
  assert.ok(!svg.includes('<b>'));
  assert.match(svg, /aria-label="Link bx\/b"/);
  const squares = (svg.match(/h1v1h-1z/g) || []).length;
  let dark = 0;
  for (let r = 0; r < code.size; r += 1) for (let c = 0; c < code.size; c += 1) dark += code.dark(r, c) ? 1 : 0;
  assert.equal(squares, dark);
});
