// sec-fix (sec-agent-1): the inline-image token can't be forged or restored inside an attribute.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.__HS_BOOT = { platform: 'macos' };
const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
const { renderMarkdown, restoreInlineImages } = await import(`${WEB}/lib/common.mjs`);

// Every <img …> must be a whole tag in a text position: never inside another tag's attribute.
function imgInsideAttribute(html) {
  const tags = html.match(/<[^>]*>/g) || [];
  return tags.some((tag) => /^<(?!img\b)/i.test(tag) && /<img/i.test(tag.slice(1)));
}

test('sec-agent-1 payload (old @@HERMES_IMAGE_0@@ token) no longer breaks out of href', () => {
  const evil = "Note ![a](https://x.example/p/style=background-image:url('/__proxy/aHR0cDovLzEyNy4wLjAuMTo1ODc4OC9hcGkveA')/) [ ok](https://a.example/@@HERMES_IMAGE_0@@)";
  const html = renderMarkdown(evil);
  assert.ok(!imgInsideAttribute(html), html);
  assert.ok(!/href="[^"]*<img/.test(html));
  assert.ok(!/ style=/.test(html.replace(/src="[^"]*"/g, '')), 'no style attribute outside the src value');
});

test('the private-use token characters are stripped from input, so a token can never be forged', () => {
  for (const evil of [
    'Note ![a](https://x.example/p/style=x/) [ ok](https://a.example/\uE0000\uE001)',
    '![a](https://x.example/i.png) https://b.example/\uE0000\uE001 tail',
    '[click \uE0000\uE001](https://a.example/)',
  ]) {
    const html = renderMarkdown(evil);
    assert.ok(!imgInsideAttribute(html), html);
    assert.ok(!html.includes('\uE000') && !html.includes('\uE001'), 'no raw token characters left');
  }
});

test('a generated token that ends up inside an autolink href is dropped there, kept as an image in text', () => {
  const html = renderMarkdown('see https://b.example/![a](https://x.example/i.png) and more');
  assert.ok(!imgInsideAttribute(html), html);
});

test('legit inline images still render', () => {
  const html = renderMarkdown('Here ![chart](https://x.example/chart.png) done, and **bold** with a [link](https://a.example/).');
  assert.match(html, /<img src="https:\/\/x\.example\/chart\.png" alt="chart"/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<a href="https:\/\/a\.example\/" target="_blank" rel="noopener noreferrer">link<\/a>/);
});

test('restoreInlineImages restores only outside tags', () => {
  const images = ['<img src="x" alt="" />'];
  assert.equal(restoreInlineImages('a \uE0000\uE001 b', images), 'a <img src="x" alt="" /> b');
  assert.equal(restoreInlineImages('<a href="https://h/\uE0000\uE001">t</a>', images), '<a href="https://h/">t</a>');
  assert.equal(restoreInlineImages('<a href="https://h/">\uE0000\uE001</a>', images), '<a href="https://h/"><img src="x" alt="" /></a>');
});
