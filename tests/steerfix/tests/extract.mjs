// Pull top-level function declarations out of sidepanel.js by name (brace matching that skips
// strings, template literals and comments), so the real Capiz steer code runs in a vm sandbox.
import { readFileSync } from 'node:fs';

export function extractFunctions(source, names) {
  return names.map((name) => extractOne(source, name)).join('\n\n');
}

function extractOne(source, name) {
  const re = new RegExp(`^(async )?function ${name}\\(`, 'm');
  const m = re.exec(source);
  if (!m) throw new Error(`function ${name} not found`);
  let i = source.indexOf('{', source.indexOf(')', m.index) );
  // skip default-param object braces in the signature: find the '{' that follows ') ' at top level
  i = bodyStart(source, m.index);
  const end = matchBrace(source, i);
  return source.slice(m.index, end + 1);
}

function bodyStart(src, from) {
  // walk the parameter list with paren depth, then the next '{'
  let i = src.indexOf('(', from);
  let depth = 0;
  for (; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') { depth -= 1; if (depth === 0) break; }
    else if (ch === "'" || ch === '"' || ch === '`') i = skipString(src, i);
  }
  return src.indexOf('{', i);
}

function skipString(src, i) {
  const q = src[i];
  for (let j = i + 1; j < src.length; j += 1) {
    if (src[j] === '\\') { j += 1; continue; }
    if (q === '`' && src[j] === '$' && src[j + 1] === '{') { j = matchBrace(src, j + 1); continue; }
    if (src[j] === q) return j;
  }
  throw new Error('unterminated string');
}

function matchBrace(src, i) {
  let depth = 0;
  for (let j = i; j < src.length; j += 1) {
    const ch = src[j];
    if (ch === "'" || ch === '"' || ch === '`') { j = skipString(src, j); continue; }
    if (ch === '/' && src[j + 1] === '/') { j = src.indexOf('\n', j); continue; }
    if (ch === '/' && src[j + 1] === '*') { j = src.indexOf('*/', j) + 1; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') { depth -= 1; if (depth === 0) return j; }
  }
  throw new Error('unbalanced');
}

export function extractConstLine(source, name) {
  const re = new RegExp(`^const ${name} = .*;$`, 'm');
  const m = re.exec(source);
  if (!m) throw new Error(`const ${name} not found`);
  return m[0];
}

export const readSidepanel = () => readFileSync(new URL('../../../Capiz/Web/sidepanel.js', import.meta.url), 'utf8');
