// The examples of tests/chat/contract, written out, for the tests of the page.
import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(`../contract/${name}.json`, import.meta.url), 'utf8'));
const shapes = read('shapes');
/** "=Chat/1" is the second example of that shape; "=repeat", "=units" and "=list" stand for long texts, odd letters and long lists. */
export function expand(value) {
  if (typeof value === 'string' && value.startsWith('=')) { const [name, at = '0'] = value.slice(1).split('/'); return expand(shapes[name][at]); }
  if (Array.isArray(value)) return value.map(expand);
  if (!value || typeof value !== 'object') return value;
  if ('=repeat' in value) return value['=repeat'][0].repeat(value['=repeat'][1]);
  if ('=units' in value) return String.fromCharCode(...value['=units']);
  if ('=list' in value) return Array(value['=list'][1]).fill(expand(value['=list'][0]));
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, expand(entry)]));
}
export const commands = expand(read('commands'));
export const events = expand(read('events'));
export const errors = read('errors');
export const refused = read('refused').map((entry) => ({ ...entry, payload: expand(entry.payload) }));
export const marks = read('marks');
export const shape = (name) => expand(`=${name}`);
