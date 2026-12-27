// Capiz: a small QR code encoder for the Telegram setup link (Connections › Messaging, product decision).
// Written for Capiz from the public QR code standard (ISO/IEC 18004): byte mode, error correction level M,
// versions 1-10 (up to 213 bytes), all eight masks scored with the standard penalty rules. No library, no network.
//
// Pure functions (node-tested in tests/stage2/conn/tests/qr.test.mjs, decoded with macOS CoreImage):
//   encodeQR(text | bytes, { minVersion, mask }) → { version, size, mask, modules: Uint8Array (1 = dark), dark(r, c) }
//   qrSvgMarkup(code, { quiet, scale, dark, light }) → an <svg> string (generated geometry only, no user text)
// The page calls qrElement(text, { label, pixels }) to get a ready <figure>; it never throws for long input
// (null is returned when the text does not fit version 10).

export const QR_MAX_VERSION = 10;
export const QR_MODE_BYTE = 0b0100;
export const QR_ECC_M_BITS = 0b00; // the two error-correction bits in the format string (L 01, M 00, Q 11, H 10)

// Error correction level M per version: EC codewords per block and the block groups [count, data codewords].
const BLOCKS_M = [
  null,
  { ec: 10, groups: [[1, 16]] },
  { ec: 16, groups: [[1, 28]] },
  { ec: 26, groups: [[1, 44]] },
  { ec: 18, groups: [[2, 32]] },
  { ec: 24, groups: [[2, 43]] },
  { ec: 16, groups: [[4, 27]] },
  { ec: 18, groups: [[4, 31]] },
  { ec: 22, groups: [[2, 38], [2, 39]] },
  { ec: 22, groups: [[3, 36], [2, 37]] },
  { ec: 26, groups: [[4, 43], [1, 44]] },
];

// Centre rows/columns of the alignment patterns.
const ALIGNMENT = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

/** Modules per side for a version (21 for version 1, +4 per version). */
export function qrSize(version) {
  return 17 + 4 * version;
}

/** Data codewords (after error correction is taken out) for a version at level M. */
export function dataCodewords(version) {
  const spec = BLOCKS_M[version];
  if (!spec) throw new RangeError(`QR version ${version} is not supported`);
  return spec.groups.reduce((sum, [count, size]) => sum + count * size, 0);
}

/** Every codeword (data + error correction) for a version at level M. */
export function totalCodewords(version) {
  const spec = BLOCKS_M[version];
  const blocks = spec.groups.reduce((sum, [count]) => sum + count, 0);
  return dataCodewords(version) + blocks * spec.ec;
}

function countBits(version) {
  return version <= 9 ? 8 : 16;
}

/** The most bytes a version holds in byte mode at level M (14 for version 1 … 213 for version 10). */
export function byteCapacity(version) {
  return Math.floor((dataCodewords(version) * 8 - 4 - countBits(version)) / 8);
}

/** The smallest version (≥ minVersion) that fits `length` bytes, or 0 when none up to version 10 does. */
export function chooseVersion(length, minVersion = 1) {
  for (let v = Math.max(1, Math.min(QR_MAX_VERSION, minVersion | 0)); v <= QR_MAX_VERSION; v += 1) {
    if (length <= byteCapacity(v)) return v;
  }
  return 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Galois field GF(2^8) with the QR polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let value = 1;
  for (let power = 0; power < 255; power += 1) {
    GF_EXP[power] = value;
    GF_LOG[value] = power;
    value <<= 1;
    if (value & 0x100) value ^= 0x11d;
  }
  for (let power = 255; power < 512; power += 1) GF_EXP[power] = GF_EXP[power - 255];
})();

/** a × b in GF(256). */
export function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

/** α^n in GF(256). */
export function gfPow2(n) {
  return GF_EXP[((n % 255) + 255) % 255];
}

/**
 * The Reed-Solomon generator polynomial of a degree: (x − α^0)(x − α^1)…(x − α^(degree−1)), coefficients from the
 * highest power down, the leading 1 left out (degree values).
 */
export function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const root = gfPow2(i);
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];                 // × x
      next[j + 1] ^= gfMul(poly[j], root); // × α^i (minus is plus in GF(2^8))
    }
    poly = next;
  }
  return poly.slice(1);
}

/** The error-correction codewords for one block of data codewords (polynomial long division by the generator). */
export function rsEncode(data, degree) {
  const generator = rsGenerator(degree);
  const remainder = new Array(degree).fill(0);
  for (const byte of data) {
    const factor = (byte ^ remainder[0]) & 0xff;
    remainder.shift();
    remainder.push(0);
    if (factor !== 0) {
      for (let i = 0; i < degree; i += 1) remainder[i] ^= gfMul(generator[i], factor);
    }
  }
  return remainder;
}

// ---------------------------------------------------------------------------------------------------------------
// Bit stream: mode, count, bytes, terminator, padding

/** UTF-8 bytes of a string (or the bytes given). */
export function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (Array.isArray(input)) return Uint8Array.from(input);
  return new TextEncoder().encode(String(input ?? ''));
}

/** The data codewords for `bytes` in byte mode at `version` (level M), padded with 0xEC 0x11. */
export function dataStream(bytes, version) {
  const capacity = dataCodewords(version);
  const bits = [];
  const push = (value, length) => { for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1); };
  push(QR_MODE_BYTE, 4);
  push(bytes.length, countBits(version));
  for (const byte of bytes) push(byte, 8);
  const room = capacity * 8;
  if (bits.length > room) throw new RangeError('The text is too long for this QR version');
  push(0, Math.min(4, room - bits.length)); // terminator
  while (bits.length % 8) bits.push(0);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j];
    out.push(byte);
  }
  for (let pad = 0; out.length < capacity; pad += 1) out.push(pad % 2 === 0 ? 0xec : 0x11);
  return out;
}

/** Split data codewords into blocks, add error correction, and interleave them in the order they are placed. */
export function interleave(data, version) {
  const spec = BLOCKS_M[version];
  const blocks = [];
  let offset = 0;
  for (const [count, size] of spec.groups) {
    for (let n = 0; n < count; n += 1) {
      const chunk = data.slice(offset, offset + size);
      offset += size;
      blocks.push({ data: chunk, ec: rsEncode(chunk, spec.ec) });
    }
  }
  const out = [];
  const longest = Math.max(...blocks.map((block) => block.data.length));
  for (let i = 0; i < longest; i += 1) for (const block of blocks) if (i < block.data.length) out.push(block.data[i]);
  for (let i = 0; i < spec.ec; i += 1) for (const block of blocks) out.push(block.ec[i]);
  return { codewords: out, blocks };
}

// ---------------------------------------------------------------------------------------------------------------
// Format and version information (BCH codes)

/** The 15-bit format string for level M and a mask (BCH(15,5), generator 0x537, XOR mask 0x5412). */
export function formatBits(mask, eccBits = QR_ECC_M_BITS) {
  const data = ((eccBits & 3) << 3) | (mask & 7);
  let rem = data << 10;
  for (let bit = 14; bit >= 10; bit -= 1) if (rem & (1 << bit)) rem ^= 0x537 << (bit - 10);
  return ((data << 10) | rem) ^ 0x5412;
}

/** The 18-bit version string (versions 7+; BCH(18,6), generator 0x1F25). */
export function versionBits(version) {
  let rem = version << 12;
  for (let bit = 17; bit >= 12; bit -= 1) if (rem & (1 << bit)) rem ^= 0x1f25 << (bit - 12);
  return (version << 12) | rem;
}

/** Whether mask `mask` flips the module at (row, col). */
export function maskBit(mask, row, col) {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: throw new RangeError(`Unknown mask ${mask}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Matrix

class Grid {
  constructor(version) {
    this.version = version;
    this.size = qrSize(version);
    this.cells = new Uint8Array(this.size * this.size);
    this.fixed = new Uint8Array(this.size * this.size); // 1 = function pattern (never masked, never data)
  }
  at(row, col) { return this.cells[row * this.size + col]; }
  set(row, col, dark) { this.cells[row * this.size + col] = dark ? 1 : 0; }
  fix(row, col, dark) {
    if (row < 0 || col < 0 || row >= this.size || col >= this.size) return;
    this.set(row, col, dark);
    this.fixed[row * this.size + col] = 1;
  }
  isFixed(row, col) { return this.fixed[row * this.size + col] === 1; }
}

function drawFinder(grid, top, left) {
  for (let dr = -1; dr <= 7; dr += 1) {
    for (let dc = -1; dc <= 7; dc += 1) {
      const ring = Math.max(Math.abs(dr - 3), Math.abs(dc - 3)); // 0..3 inside, 4 = separator
      grid.fix(top + dr, left + dc, ring !== 2 && ring !== 4);
    }
  }
}

function drawAlignment(grid, centreRow, centreCol) {
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) grid.fix(centreRow + dr, centreCol + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
  }
}

function drawFunctionPatterns(grid) {
  const { size, version } = grid;
  for (let i = 0; i < size; i += 1) {
    grid.fix(6, i, i % 2 === 0);
    grid.fix(i, 6, i % 2 === 0);
  }
  drawFinder(grid, 0, 0);
  drawFinder(grid, 0, size - 7);
  drawFinder(grid, size - 7, 0);
  const centres = ALIGNMENT[version];
  const last = centres.length - 1;
  for (let i = 0; i <= last; i += 1) {
    for (let j = 0; j <= last; j += 1) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue; // under a finder
      drawAlignment(grid, centres[i], centres[j]);
    }
  }
  drawFormat(grid, 0); // reserves the areas; drawn again with the chosen mask
  if (version >= 7) drawVersion(grid);
}

/** Positions of format bit i (0 = least significant) in both copies: [[row, col], [row, col]]. */
export function formatPositions(size, i) {
  let first;
  if (i <= 5) first = [i, 8];
  else if (i === 6) first = [7, 8];
  else if (i === 7) first = [8, 8];
  else if (i === 8) first = [8, 7];
  else first = [8, 14 - i];
  const second = i <= 7 ? [8, size - 1 - i] : [size - 15 + i, 8];
  return [first, second];
}

function drawFormat(grid, mask) {
  const bits = formatBits(mask);
  for (let i = 0; i < 15; i += 1) {
    const dark = ((bits >>> i) & 1) === 1;
    for (const [row, col] of formatPositions(grid.size, i)) grid.fix(row, col, dark);
  }
  grid.fix(grid.size - 8, 8, true); // the dark module
}

/** Positions of version bit i in both copies (bottom-left block and top-right block). */
export function versionPositions(size, i) {
  const a = size - 11 + (i % 3);
  const b = Math.floor(i / 3);
  return [[a, b], [b, a]];
}

function drawVersion(grid) {
  const bits = versionBits(grid.version);
  for (let i = 0; i < 18; i += 1) {
    const dark = ((bits >>> i) & 1) === 1;
    for (const [row, col] of versionPositions(grid.size, i)) grid.fix(row, col, dark);
  }
}

/** The placement order of data modules: two-column zig-zag from the bottom right, skipping the timing column. */
export function dataPositions(grid) {
  const out = [];
  const { size } = grid;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let k = 0; k < 2; k += 1) {
        const col = right - k;
        if (!grid.isFixed(row, col)) out.push([row, col]);
      }
    }
    upward = !upward;
  }
  return out;
}

function placeData(grid, codewords) {
  const positions = dataPositions(grid);
  let index = 0;
  for (const byte of codewords) {
    for (let bit = 7; bit >= 0; bit -= 1) {
      const [row, col] = positions[index];
      grid.set(row, col, (byte >>> bit) & 1);
      index += 1;
    }
  }
  // Remainder modules (7 for versions 2-6) stay light before masking.
}

function applyMask(grid, mask) {
  const { size } = grid;
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (!grid.isFixed(row, col) && maskBit(mask, row, col)) grid.set(row, col, grid.at(row, col) ^ 1);
    }
  }
}

/** The standard mask penalty: runs (N1), 2×2 blocks (N2), finder-like patterns (N3), dark balance (N4). */
export function penalty(size, dark) {
  let score = 0;
  const line = (getter) => {
    for (let a = 0; a < size; a += 1) {
      let run = 1;
      for (let b = 1; b <= size; b += 1) {
        if (b < size && getter(a, b) === getter(a, b - 1)) { run += 1; continue; }
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
      for (let b = 0; b + 10 < size; b += 1) {
        const v = (k) => getter(a, b + k);
        const core = v(0) && !v(1) && v(2) && v(3) && v(4) && !v(5) && v(6);
        const coreLate = v(4) && !v(5) && v(6) && v(7) && v(8) && !v(9) && v(10);
        if (core && !v(7) && !v(8) && !v(9) && !v(10)) score += 40;
        if (coreLate && !v(0) && !v(1) && !v(2) && !v(3)) score += 40;
      }
    }
  };
  line((r, c) => dark(r, c));
  line((c, r) => dark(r, c));
  for (let r = 0; r + 1 < size; r += 1) {
    for (let c = 0; c + 1 < size; c += 1) {
      const v = dark(r, c);
      if (v === dark(r, c + 1) && v === dark(r + 1, c) && v === dark(r + 1, c + 1)) score += 3;
    }
  }
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) for (let c = 0; c < size; c += 1) darkCount += dark(r, c) ? 1 : 0;
  const percent = (darkCount * 100) / (size * size);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

/**
 * Encode text (UTF-8) or bytes. Options: minVersion (1-10), mask (0-7 to force one; default picks the lowest
 * penalty). Returns null when the input does not fit version 10 at level M.
 */
export function encodeQR(input, { minVersion = 1, mask = null } = {}) {
  const bytes = toBytes(input);
  const version = chooseVersion(bytes.length, minVersion);
  if (!version) return null;
  const { codewords } = interleave(dataStream(bytes, version), version);
  const base = new Grid(version);
  drawFunctionPatterns(base);
  placeData(base, codewords);
  const candidates = mask === null || mask === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [mask & 7];
  let best = null;
  const scores = [];
  for (const m of candidates) {
    const grid = new Grid(version);
    grid.cells.set(base.cells);
    grid.fixed.set(base.fixed);
    applyMask(grid, m);
    drawFormat(grid, m);
    const score = penalty(grid.size, (r, c) => grid.at(r, c));
    scores[m] = score;
    if (!best || score < best.score) best = { grid, mask: m, score };
  }
  const { grid } = best;
  const modules = grid.cells;
  return {
    version,
    size: grid.size,
    mask: best.mask,
    penalties: scores,
    modules,
    functionModules: grid.fixed,
    dark: (row, col) => modules[row * grid.size + col] === 1,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Rendering

/** An SVG string for a code: one path of unit squares, `quiet` modules of margin (4 is the standard minimum). */
export function qrSvgMarkup(code, { quiet = 4, scale = 1, dark = '#000', light = '#fff', title = '' } = {}) {
  if (!code) return '';
  const span = code.size + quiet * 2;
  let path = '';
  for (let r = 0; r < code.size; r += 1) {
    for (let c = 0; c < code.size; c += 1) {
      if (code.dark(r, c)) path += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
  }
  const px = span * scale;
  const safeTitle = String(title || '').replace(/[<>&"']/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${span} ${span}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img"${safeTitle ? ` aria-label="${safeTitle}"` : ''}><rect width="${span}" height="${span}" fill="${light}"/><path d="${path}" fill="${dark}"/></svg>`;
}

/**
 * A <figure> with the code for the page (DOM only). `pixels` is the drawn width; the modules always sit on a white
 * tile with black ink so phone cameras read it in every theme. Returns null when the text is too long.
 */
export function qrElement(text, { label = '', pixels = 176 } = {}) {
  const code = encodeQR(text);
  if (!code) return null;
  const doc = globalThis.document;
  const figure = doc.createElement('figure');
  figure.className = 'hs-conn-qr';
  figure.dataset.version = String(code.version);
  figure.dataset.mask = String(code.mask);
  const holder = doc.createElement('div');
  holder.className = 'hs-conn-qr-tile';
  // Trusted markup: geometry generated above from the encoded bits; the label is stripped of markup characters.
  holder.innerHTML = qrSvgMarkup(code, { quiet: 4, title: label });
  const svg = holder.firstElementChild;
  if (svg) { svg.setAttribute('width', String(pixels)); svg.setAttribute('height', String(pixels)); }
  figure.append(holder);
  return figure;
}
