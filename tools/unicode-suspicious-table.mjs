#!/usr/bin/env node
// Capiz (security round 3, sec-fix3, rck2-1): the expected table of "suspicious" code points, generated from
// the Unicode data of the node runtime that runs it (process.versions.unicode), independently of
// Capiz/Web/lib/text-safety.mjs. Rule (THREAT-MODEL §5.5): \p{Cc} but tab/LF, \p{Cf}, \p{Co}, \p{Cn}, \p{Cs},
// \p{Zl}, \p{Zp}, \p{Zs} but U+0020, \p{Default_Ignorable_Code_Point}, \p{Bidi_Control}, U+2800, U+1D159, and (sec-fix4,
// rck3-1) U+FFFC, U+16910: assigned characters that draw nothing in the approval card's font.
//
// Output (stdout), one range per line:  <kind> <first hex> <last hex>
//   kind S = suspicious and assigned in this Unicode version; N = unassigned (Cn) in this version (suspicious too).
// Header lines start with '#'. Used by tests/security/sec-fix3/tests (node, exhaustive) and by the guard test runner
// (Swift's UnicodeSafety must agree wherever both Unicode versions assign the code point).
//
// Usage: node tools/unicode-suspicious-table.mjs > table.txt     (or import { buildTable } from this file)

const TESTS = {
  Cc: /^\p{Cc}$/u, Cf: /^\p{Cf}$/u, Co: /^\p{Co}$/u, Cn: /^\p{Cn}$/u, Cs: /^\p{Cs}$/u, Zl: /^\p{Zl}$/u, Zp: /^\p{Zp}$/u,
  Zs: /^\p{Zs}$/u, DI: /^\p{Default_Ignorable_Code_Point}$/u, Bidi: /^\p{Bidi_Control}$/u,
};
const EXTRA = new Set([0x2800, 0x1D159, 0xFFFC, 0x16910]);

/** 'S', 'N' or '' for one code point (a number). */
export function expectedKind(cp) {
  const c = String.fromCodePoint(cp);
  if (TESTS.Cn.test(c)) return 'N';
  if (cp === 0x09 || cp === 0x0A || cp === 0x20) return '';
  for (const [name, re] of Object.entries(TESTS)) if (name !== 'Cn' && re.test(c)) return 'S';
  return EXTRA.has(cp) ? 'S' : '';
}

/** The whole code space as ranges: [{ kind, first, last }] for kinds S and N. */
export function buildTable() {
  const ranges = [];
  let current = null;
  for (let cp = 0; cp <= 0x10FFFF; cp += 1) {
    const kind = expectedKind(cp);
    if (current && current.kind === kind && current.last === cp - 1) { current.last = cp; continue; }
    if (current && current.kind) ranges.push(current);
    current = { kind, first: cp, last: cp };
  }
  if (current && current.kind) ranges.push(current);
  return ranges;
}

const isMain = import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('unicode-suspicious-table.mjs');
if (isMain) {
  const ranges = buildTable();
  const count = (k) => ranges.filter((r) => r.kind === k).reduce((n, r) => n + r.last - r.first + 1, 0);
  const lines = [`# node ${process.versions.node} unicode ${process.versions.unicode}`, `# S ${count('S')} N ${count('N')}`];
  for (const r of ranges) lines.push(`${r.kind} ${r.first.toString(16)} ${r.last.toString(16)}`);
  process.stdout.write(lines.join('\n') + '\n');
}
