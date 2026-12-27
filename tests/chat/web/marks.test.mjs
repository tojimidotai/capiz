// The marks of the model (marks.mjs): which ones are found, which ones are real, and what they say.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GROUP, ONE, findMarks, isSingle, judgeMark, markWords, sentenceBefore, settledEnd, shortName, usedMarks } from '../../../Capiz/Web/studio/pages/local-chat/marks.mjs';
import strings from '../../../Capiz/Web/studio/pages/local-chat/strings.mjs';
import { marks } from './contract.mjs';

const t = (key, values = {}) => strings[key].replace(/\{(\w+)\}/g, (_, name) => values[name]);
const answer = { given: [{ n: 1, file: 'f-1', name: 'Studio lease 2027.pdf', pages: 24, from: 1, to: 20 }, { n: 2, file: 'f-2', name: 'notes.txt', pages: 0, from: 0, to: 0 }], sources: [3] };
const sources = [{ n: 3, site: 'nyc.gov', pictures: [{ k: 1, alt: 'The kitchen', w: 1200, h: 800 }] }, { n: 4, site: 'other.example', pictures: [{ k: 1, alt: '', w: 400, h: 300 }] }];
const files = [{ id: 'f-5', n: 5, kind: 'picture', name: 'Floor plan.png' }, { id: 'f-6', n: 6, kind: 'pdf', name: 'new.pdf' }];
const real = (text) => findMarks(text).flatMap((group) => group.marks).map((mark) => judgeMark(mark, answer, sources));

test('the letters are those of ChatMark in Swift, and every case of the contract is found', () => {
  const swift = readFileSync(new URL('../../../Capiz/Sources/App/ChatTypes.swift', import.meta.url), 'utf8');
  assert.equal(ONE, JSON.parse(swift.match(/static let one = (".*")/)[1]));
  assert.equal(GROUP, `\\[${ONE}(?: ?[,;] ?${ONE})*\\]`);
  for (const { text, marks: wanted } of marks) assert.deepEqual(findMarks(text).flatMap((group) => group.marks).map((mark) => (mark.kind === 'source' ? `w${mark.n}${mark.picture === null ? '' : ` i${mark.picture}`}` : `d${mark.n}${mark.page === null ? '' : ` p${mark.page}`}`)), wanted, text);
});

test('only what was in the request of this answer is real', () => {
  assert.deepEqual(real('[d1 p3]')[0], { kind: 'page', key: 'd1p3', n: 1, page: 3, file: 'f-1', name: 'Studio lease 2027.pdf', pages: 24 });
  assert.equal(real('[d2]')[0].page, 0);
  assert.equal(real('[w3]')[0].source.site, 'nyc.gov');
  for (const [why, text] of Object.entries({ 'page 99': '[d1 p99]', 'page 0': '[d1 p0]', 'file 7': '[d7 p1]', 'a page that was cut': '[d1 p21]', 'no page of a file that has pages': '[d1]', 'a page of a file that has none': '[d2 p1]', 'a source of another answer': '[w4]', 'a source of another chat': '[w9]' })) {
    assert.deepEqual(real(text), [null], why);
    assert.equal(markWords(real(text)[0], t), 'source not found', why);
  }
  assert.equal(judgeMark({ kind: 'source', n: 3 }, answer, []), null, 'a source that the chat does not have');
  assert.equal(judgeMark({ kind: 'page', n: 1, page: 3 }, {}, sources), null, 'an answer that was given nothing');
});

test('a picture: of a source of this answer that has it, or one that the person has added', () => {
  const judge = (text) => findMarks(text).flatMap((group) => group.marks).map((mark) => judgeMark(mark, answer, sources, files))[0];
  const picture = judge('[w3 i1]');
  assert.deepEqual([picture.key, picture.source.site, picture.picture.alt], ['w3', 'nyc.gov', 'The kitchen']);
  assert.equal(judge('[w3]').picture, undefined);
  assert.deepEqual(judge('[d5]'), { kind: 'page', key: 'd5', n: 5, page: 0, file: 'f-5', name: 'Floor plan.png', pages: 0, picture: true });
  for (const [why, text] of Object.entries({ 'a picture that the page does not have': '[w3 i2]', 'number 0': '[w3 i0]', 'of a source of another answer': '[w4 i1]', 'a file that was not given to this answer': '[d6]', 'a page of a picture': '[d5 p1]' })) assert.equal(judge(text), null, why);
  // One source is one entry in the list below the answer, however many of its pictures are shown.
  assert.deepEqual(usedMarks({ ...answer, text: '[w3 i1] and [w3], [w3 i9].' }, sources), [judge('[w3]')]);
});

test('the words name the file only where there are several', () => {
  const [page, file, source] = real('[d1 p3; d2, w3]');
  assert.equal(markWords(page, t), 'Studio lease 2027, p. 3');
  assert.equal(markWords(page, t, { single: true }), 'p. 3');
  assert.equal(markWords(file, t, { single: true }), 'notes');
  assert.equal(markWords(source, t), 'nyc.gov');
  assert.ok(isSingle([{ kind: 'pdf' }, { kind: 'picture' }]) && !isSingle([{ kind: 'pdf' }, { kind: 'text' }]));
  assert.equal(shortName('A very long name of a document that goes on and on, version 12.docx').length, 28);
  assert.ok(shortName('A very long name of a document that goes on and on, version 12.docx').endsWith('version 12'));
  assert.equal(shortName('.env'), '.env');
});

test('the marks of an answer, each once, and not those inside code', () => {
  const text = 'One [d1 p3]. Two [d1 p3, w3].\n```\n[d1 p4]\n```\nThree `[d1 p5]` [d1 p99].\n~~~\n[d1 p6]';
  assert.deepEqual(usedMarks({ ...answer, text }, sources).map((mark) => mark.key), ['d1p3', 'w3']);
  assert.deepEqual(usedMarks({ ...answer, text: 'Your plan:\n\n[d5]\n\nIt has two doors.' }, sources, files).map((mark) => mark.key), ['d5'], 'a picture of the person');
});

test('a mark that is still being written is held back', () => {
  for (const [text, end] of [['Rent [', 5], ['Rent [d', 5], ['Rent [d1 p', 5], ['Rent [d1 p3; w', 5], ['Rent [d1 p3]', 12], ['Look [w3 i', 5], ['Look [w3 i1', 5], ['> [!TI', 2], ['> [!TIP]', 8], ['> [!two words', 13], ['Rent [a', 7], ['[x] y', 5], [`Rent [${'d1, '.repeat(40)}`, 166]]) assert.equal(settledEnd(text), end, text);
});

test('the sentence before a mark', () => {
  assert.equal(sentenceBefore('The rent is $2,450 a month. It is due on the first day of each month '), 'It is due on the first day of each month');
  assert.equal(sentenceBefore('You pay a deposit of $7,350 first. Yes. '), 'You pay a deposit of $7,350 first. Yes.');
  assert.equal(sentenceBefore('As Mr. Example says on p. 4 of the letter'), 'As Mr. Example says on p. 4 of the letter');
  assert.equal(sentenceBefore('これは長い文章であり、ここで一度終わりますよね、たぶん。次の文章もかなり長くてここで終わりますよね、たぶん'), '次の文章もかなり長くてここで終わりますよね、たぶん');
  assert.equal(sentenceBefore('x'.repeat(3000)).length, 1000);
  assert.equal(sentenceBefore('a', { least: Infinity }), 'a');
  assert.equal(sentenceBefore(''), '');
});
