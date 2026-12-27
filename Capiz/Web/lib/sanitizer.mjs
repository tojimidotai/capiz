// SECURITY BOUNDARY: Trusted Output — every dynamic HTML string rendered into
// an extension surface passes through DOMPurify before reaching the DOM.
//
// renderMarkdownSafe keeps the extension's battle-tested markdown renderer as
// the parser (its output escapes text and restricts link/image protocols) and
// adds DOMPurify as the industry-standard output sanitizer. For benign input
// the sanitized output is byte-identical to the raw renderer output; hostile
// input (raw HTML, javascript: URLs, attribute breakouts) is neutralized.
//
// Non-DOM contexts (MV3 service worker) cannot run DOMPurify; the module
// fails closed there rather than throwing or returning unsanitized markup: the
// input is returned as escaped plain text, never as live HTML.

import createDOMPurify from './vendor/purify.es.mjs';
import { escapeHtml, renderMarkdown } from './common.mjs';
import { renderAdaptiveMarkdown, renderPlainResponse } from './adaptive-ui.mjs';

let purifyInstance = null;
let markdownInstance = null;

// DOMPurify 3.2+ removed `target` from its default allowlist. The markdown
// renderer emits target="_blank" + rel="noopener noreferrer" on links;
// without re-adding it, chat links would open inside the panel instead of a
// new tab. ADD_ATTR lets the attribute survive filtering; the
// afterSanitizeAttributes hook then prunes every non-conforming case so no
// other element or frame-busting value (_self/_top/_parent) can survive.
const SANITIZE_OPTIONS = Object.freeze({ ADD_ATTR: ['target'] });

function getPurifier() {
  if (purifyInstance) return purifyInstance;
  if (typeof window !== 'undefined' && window?.document && typeof window.document.createElement === 'function') {
    purifyInstance = createDOMPurify(window);
    purifyInstance.addHook('afterSanitizeAttributes', (node) => {
      if (!node?.hasAttribute?.('target')) return;
      const isBlankAnchor = node.nodeName === 'A'
        && node.getAttribute('target') === '_blank'
        && /\bnoopener\b/i.test(node.getAttribute('rel') || '');
      if (!isBlankAnchor) node.removeAttribute('target');
    });
  }
  return purifyInstance;
}

// Security round (sec-agent-1, sec-web-1 #5, sec-agent-11): markdown (agent replies, SKILL.md, Kanban/Inbox text,
// memory notes) gets its own strict profile instead of DOMPurify's defaults. No style, id or name attributes (no
// hostile CSS, no DOM clobbering), no forms, inputs, media, frames, objects or <style>; data-* only for the renderer's
// own names; href only absolute http(s)/mailto; img src only data:image (raster) or blob:, never a relative or
// app-origin URL (hermes-studio://app/__proxy/… or any bundled path). Vivid replies may also keep the renderer's chart
// SVG and its copy/ask buttons.
const MARKDOWN_FORBID_TAGS = Object.freeze([
  'style', 'form', 'input', 'button', 'textarea', 'select', 'option', 'optgroup', 'fieldset', 'legend', 'label', 'datalist',
  'output', 'video', 'audio', 'source', 'track', 'picture', 'canvas', 'dialog', 'template', 'slot', 'marquee', 'meter',
  'progress', 'object', 'embed', 'iframe', 'frame', 'frameset', 'link', 'meta', 'base', 'noscript', 'map', 'area',
  'svg', 'math', 'foreignobject', 'use', 'image', 'animate', 'animatemotion', 'animatetransform', 'set', 'mpath', 'filter',
  'pattern', 'mask', 'symbol', 'marker', 'script',
]);
const MARKDOWN_FORBID_ATTR = Object.freeze([
  'style', 'id', 'name', 'srcset', 'sizes', 'usemap', 'formaction', 'form', 'action', 'background', 'ping', 'poster',
  'xlink:href', 'href:xlink', 'xmlns', 'autofocus', 'contenteditable', 'draggable', 'accesskey', 'is', 'slot', 'part',
  'popover', 'popovertarget', 'srcdoc', 'manifest', 'longdesc', 'lowsrc', 'dynsrc', 'codebase', 'cite',
]);
const VIVID_SVG_TAGS = Object.freeze(['svg', 'rect', 'polyline', 'polygon', 'line', 'circle', 'path', 'text', 'tspan', 'g', 'title']);
const MARKDOWN_DATA_ATTRS = /^data-(?:haui-(?:action|value|view|type|sig|id|risky)|slot|count|trend|tone|session-media|media-path|lang|highlight|artifact-(?:path|kind|family|state))$/;
const SAFE_HREF = /^(?:https?:\/\/|mailto:)/i;
const SAFE_IMG_SRC = /^(?:data:image\/(?:png|jpe?g|gif|webp|avif|bmp);|blob:)/i;

function markdownProfile(vivid) {
  return Object.freeze({
    USE_PROFILES: { html: true },
    ADD_TAGS: vivid ? [...VIVID_SVG_TAGS, 'button'] : [],
    FORBID_TAGS: vivid ? MARKDOWN_FORBID_TAGS.filter((tag) => !VIVID_SVG_TAGS.includes(tag) && tag !== 'button') : MARKDOWN_FORBID_TAGS,
    FORBID_ATTR: MARKDOWN_FORBID_ATTR,
    ADD_ATTR: vivid
      ? ['target', 'viewbox', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'points', 'rx', 'ry', 'r', 'cx', 'cy', 'd', 'text-anchor', 'dominant-baseline', 'focusable']
      : ['target'],
    ALLOW_DATA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
  });
}
const MARKDOWN_OPTIONS = markdownProfile(false);
const VIVID_OPTIONS = markdownProfile(true);

function getMarkdownPurifier() {
  if (markdownInstance) return markdownInstance;
  if (typeof window !== 'undefined' && window?.document && typeof window.document.createElement === 'function') {
    markdownInstance = createDOMPurify(window);
    markdownInstance.addHook('uponSanitizeAttribute', (node, data) => {
      const name = String(data.attrName || '').toLowerCase();
      if (name.startsWith('data-')) {
        data.forceKeepAttr = MARKDOWN_DATA_ATTRS.test(name) ? true : undefined;
        if (!MARKDOWN_DATA_ATTRS.test(name)) data.keepAttr = false;
        return;
      }
      const value = String(data.attrValue || '').trim();
      if (name === 'href' && !SAFE_HREF.test(value)) data.keepAttr = false;
      if (name === 'src' && !(node.nodeName === 'IMG' && SAFE_IMG_SRC.test(value))) data.keepAttr = false;
      if (name === 'type' && node.nodeName === 'BUTTON' && value !== 'button') data.keepAttr = false;
      if (name === 'class' && !/^[A-Za-z0-9_\- ]{0,200}$/.test(value)) data.keepAttr = false;
    });
    markdownInstance.addHook('afterSanitizeAttributes', (node) => {
      if (node.nodeName === 'A' && !node.hasAttribute('href')) node.removeAttribute('target');
      if (!node?.hasAttribute?.('target')) return;
      const isBlankAnchor = node.nodeName === 'A'
        && node.getAttribute('target') === '_blank'
        && /\bnoopener\b/i.test(node.getAttribute('rel') || '');
      if (!isBlankAnchor) node.removeAttribute('target');
    });
  }
  return markdownInstance;
}

/**
 * Sanitize markdown renderer output with the strict markdown profile (see above).
 * @param {string} html renderer output (from untrusted text)
 * @param {{ vivid?: boolean }} options vivid keeps the renderer's chart SVG and buttons
 * @returns {string} sanitized HTML (escaped plain text when no DOM is available)
 */
export function sanitizeMarkdownHtml(html = '', { vivid = false } = {}) {
  const instance = getMarkdownPurifier();
  const value = String(html ?? '');
  return instance ? instance.sanitize(value, vivid ? VIVID_OPTIONS : MARKDOWN_OPTIONS) : escapeHtml(value);
}

/**
 * Sanitize an HTML string with DOMPurify defaults (app-built markup such as theme cards; never markdown).
 * @param {string} html raw HTML to sanitize
 * @returns {string} sanitized HTML (escaped plain text when no DOM is available)
 */
export function sanitizeHtml(html = '') {
  const instance = getPurifier();
  const value = String(html ?? '');
  return instance ? instance.sanitize(value, SANITIZE_OPTIONS) : escapeHtml(value);
}

/**
 * Render markdown to sanitized HTML.
 * @param {string} value markdown source (untrusted)
 * @returns {string} sanitized HTML
 */
export function renderMarkdownSafe(value = '') {
  if (!getMarkdownPurifier()) return escapeHtml(value);
  return sanitizeMarkdownHtml(renderMarkdown(value));
}

/**
 * Render an assistant reply in the chosen response style, sanitized.
 * Rich text is exactly renderMarkdownSafe; Vivid UI adds validated Hermes
 * Adaptive UI blocks; Plain text drops Markdown formatting. `streaming: false`
 * marks a settled reply, so an open Vivid block is read as it stands; left
 * out, an open block is treated as still arriving.
 * @param {string} value reply text (untrusted)
 * @param {{ style?: string, labels?: object, streaming?: boolean }} options
 * @returns {string} sanitized HTML
 */
export function renderResponseSafe(value = '', { style = 'rich', labels, streaming = true } = {}) {
  if (style !== 'vivid' && style !== 'plain') return renderMarkdownSafe(value);
  if (!getMarkdownPurifier()) return escapeHtml(value);
  const html = style === 'vivid' ? renderAdaptiveMarkdown(value, { labels, streaming }) : renderPlainResponse(value);
  return sanitizeMarkdownHtml(html, { vivid: style === 'vivid' });
}
