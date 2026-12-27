// Capiz: the page kit (BUILD-PLAN §4.5, DESIGN §3-4). Every management page builds its UI from these
// components, so 13 pages read as one app and parallel builders cannot drift. Look: Web/studio/kit.css.
//
// Rules: strings are always text (never HTML) except kit.markdown (rendered by lib/common.mjs renderMarkdown and
// sanitised by DOMPurify); menus are native (bridge op menu.popup) with a DOM fallback outside the app; sheets trap
// focus and follow the Mac button order; every write control can be disabled for the read-only test with a reason.

import { hermes, HermesError, isAbort, isRemoteImageURL } from './api.mjs';
import { iconSVG, registerIcons as registerIconMap, hasIcon, MARK_IDS } from './icons.mjs';
import { commonStrings, pageStrings } from './i18n.mjs';
import { studioStore } from './store.mjs';
import * as fmt from './format.mjs';
import { renderMarkdown } from '../lib/common.mjs';
import { sanitizeMarkdownHtml } from '../lib/sanitizer.mjs';
import { stripInvisibles } from '../lib/text-safety.mjs';
import { dirty as dirtyRegistry } from './dirty.mjs';

const c = commonStrings();
const doc = () => globalThis.document;
const READ_ONLY_REASON = () => c('readOnlyReason');

// ---------------------------------------------------------------------------------------------------------------
// Basics

function appendChildren(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === true) continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else if (child && typeof child === 'object' && child.el instanceof Node) node.append(child.el);
    else if (child instanceof Node) node.append(child);
    else node.append(doc().createTextNode(String(child)));
  }
}

/**
 * h(tag, props?, ...children). props: { class, id, text, attrs, dataset, style, on, aria, role, type, title, hidden,
 * disabled, tabIndex, value, placeholder }. Strings are text nodes, never HTML. A handle with `.el` is accepted as a child.
 */
export function h(tag, props = null, ...children) {
  const node = doc().createElement(tag);
  let extra = children;
  if (props === null || props === undefined || typeof props === 'string' || props instanceof Node || Array.isArray(props) || (props && props.el instanceof Node)) {
    extra = [props, ...children];
    props = {};
  }
  const p = props || {};
  if (p.class) node.className = Array.isArray(p.class) ? p.class.filter(Boolean).join(' ') : String(p.class);
  if (p.id) node.id = p.id;
  if (p.role) node.setAttribute('role', p.role);
  if (p.title) node.title = p.title;
  if (p.type) node.setAttribute('type', p.type);
  else if (tag === 'button') node.setAttribute('type', 'button');
  if (p.hidden) node.hidden = true;
  if (p.disabled) node.disabled = true;
  if (p.tabIndex !== undefined) node.tabIndex = p.tabIndex;
  if (p.value !== undefined) node.value = p.value;
  if (p.placeholder !== undefined) node.placeholder = p.placeholder;
  if (p.text !== undefined && p.text !== null) node.textContent = String(p.text);
  for (const [name, value] of Object.entries(p.attrs || {})) {
    if (value === false || value === null || value === undefined) continue;
    node.setAttribute(name, value === true ? '' : String(value));
  }
  for (const [name, value] of Object.entries(p.aria || {})) {
    if (value === null || value === undefined) continue;
    node.setAttribute(`aria-${name}`, String(value));
  }
  for (const [name, value] of Object.entries(p.dataset || {})) {
    if (value === null || value === undefined) continue;
    node.dataset[name] = String(value);
  }
  if (p.style) {
    if (typeof p.style === 'string') node.style.cssText = p.style;
    else for (const [name, value] of Object.entries(p.style)) {
      if (name.startsWith('--')) node.style.setProperty(name, String(value));
      else node.style[name] = value;
    }
  }
  for (const [name, fn] of Object.entries(p.on || {})) if (typeof fn === 'function') node.addEventListener(name, fn);
  appendChildren(node, extra);
  return node;
}

function elOf(value) {
  if (!value) return null;
  if (value instanceof Node) return value;
  if (value.el instanceof Node) return value.el;
  if (typeof value === 'string') return doc().createTextNode(value);
  return null;
}

/** A line icon. `label` makes it an image with that accessible name; otherwise it is decorative. */
export function icon(name, { size = 16, label } = {}) {
  const span = h('span', { class: 'hs-k-icon', style: { '--hs-k-icon': `${size}px` } });
  span.innerHTML = iconSVG(name, size); // trusted: shipped glyph markup only (icons.mjs)
  if (label) {
    span.setAttribute('role', 'img');
    span.setAttribute('aria-label', label);
  } else {
    span.setAttribute('aria-hidden', 'true');
  }
  return span;
}

/** Register page-local glyphs ('<page>:<name>' → inner SVG markup). */
export function registerIcons(map) {
  registerIconMap(map);
}

/** A small spinner (decorative unless labelled). */
export function spinner({ size = 12, label } = {}) {
  const node = h('span', { class: 'hs-k-spinner', style: { '--hs-k-spin': `${size}px` } });
  if (label) { node.setAttribute('role', 'status'); node.setAttribute('aria-label', label); } else node.setAttribute('aria-hidden', 'true');
  return node;
}

function hashString(value) {
  let hash = 2166136261;
  const text = String(value || '');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Two initials for a name ("Weather brief" → "WB", "csv-tools" → "CT", "notes" → "No"). */
export function initials(name) {
  const words = String(name || '').replace(/[_./:-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) {
    const word = words[0];
    const letters = [...word];
    return (letters[0].toUpperCase() + (letters[1] || '').toLowerCase()).trim();
  }
  return ([...words[0]][0] + [...words[1]][0]).toUpperCase();
}

/** A monogram tile for plugins, apps, platforms and agents without an image (DESIGN §4.9). */
export function monogram(name, { id, shape = 'square', size = 32, glyph } = {}) {
  const tone = hashString(id || name) % 4;
  const node = h('span', {
    class: ['hs-k-mono', `is-${shape === 'circle' ? 'circle' : 'square'}`, Number(size) < 30 ? 'is-small' : null],
    dataset: { tone },
    style: { '--hs-k-mono': `${size}px` },
    attrs: { 'aria-hidden': 'true' },
  }, h('span', { class: 'hs-k-mono-text', text: initials(name) }));
  if (glyph) node.append(h('span', { class: 'hs-k-mono-glyph' }, icon(glyph, { size: Math.max(8, Math.round(size * 0.3)) })));
  return node;
}

/**
 * An image tile with the monogram as loading / error / offline fallback (product decision). Sources:
 * `src` https (remote catalog image or connector logo, fetched through the native proxy as a blob), `src` data:/blob:
 * (used as given), or `path` (+ query, profile) for a gateway image route. The monogram shows until the image has
 * decoded; on any failure it stays. Returns { el, state() → 'loading'|'loaded'|'fallback', reload() }.
 */
export function imageTile({ src, path, query, profile, name = '', id, alt = '', size = 36, shape = 'square', glyph, fit = 'cover', signal } = {}) {
  const fallback = monogram(name, { id, shape, size, glyph });
  fallback.removeAttribute('aria-hidden');
  const node = h('span', {
    class: ['hs-k-img', `is-${shape === 'circle' ? 'circle' : 'square'}`],
    style: { '--hs-k-mono': `${size}px` },
    dataset: { state: 'fallback' },
    attrs: alt || name ? { role: 'img', 'aria-label': alt || name } : { 'aria-hidden': 'true' },
  }, fallback);
  let state = 'fallback';
  let attempt = 0;
  const setState = (next) => { state = next; node.dataset.state = next; };
  async function load() {
    const mine = ++attempt;
    let url = '';
    try {
      if (typeof src === 'string' && /^(data:image\/|blob:)/i.test(src)) url = src;
      else if (typeof src === 'string' && isRemoteImageURL(src)) { setState('loading'); url = await hermes.remoteImageURL(src, { signal }); }
      else if (typeof path === 'string' && path) { setState('loading'); url = await hermes.imageURL(path, { query, profile, signal }); }
      else { setState('fallback'); return; }
      if (mine !== attempt) return;
      const img = new Image();
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.className = 'hs-k-img-el';
      img.style.objectFit = fit === 'contain' ? 'contain' : 'cover';
      img.src = url;
      await (typeof img.decode === 'function' ? img.decode() : new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; }));
      if (mine !== attempt) return;
      node.querySelector('.hs-k-img-el')?.remove();
      node.append(img);
      setState('loaded');
    } catch (error) {
      if (mine !== attempt) return;
      if (!isAbort(error)) setState('fallback');
    }
  }
  void load();
  return { el: node, state: () => state, reload: () => load() };
}

// ---------------------------------------------------------------------------------------------------------------
// Menus (native menu.popup with checks; DOM fallback outside the app)

function nativeMenuAvailable() {
  return Boolean(globalThis.HSNative && typeof globalThis.HSNative.call === 'function');
}

/** Whether the native layer draws check marks/headers itself (F0b). Otherwise checked items get a "✓ " prefix. */
export function menuChecksSupported() {
  const boot = globalThis.Capiz?.boot || {};
  return boot.menuChecks === true || Object.prototype.hasOwnProperty.call(boot, 'readOnly');
}

function menuPosition(anchor) {
  if (anchor && typeof anchor.clientX === 'number' && (anchor.clientX || anchor.clientY)) return { x: anchor.clientX, y: anchor.clientY };
  const target = anchor?.currentTarget instanceof Element ? anchor.currentTarget : (anchor instanceof Element ? anchor : null);
  if (target) {
    const rect = target.getBoundingClientRect();
    return { x: Math.round(rect.left), y: Math.round(rect.bottom + 4) };
  }
  return {};
}

/** The reason a disabled menu item gives, or '' (P-kanban hook 2). */
function disabledReasonOf(item) {
  return item && item.enabled === false && !item.header ? String(item.disabledReason || '').trim() : '';
}

/** Longest menu subtitle sent to native (`menu.popup` items, DESIGN-3 §11.3). */
export const MENU_SUBTITLE_MAX = 120;

/**
 * The `menu.popup` payload for a list of kit menu items (pure; node-tested). `subtitle` (Stage 3) is cleaned, capped at
 * 120 and passed as its own key: native draws it as NSMenuItem.subtitle (macOS 14.4+); the disabled reason stays in
 * `toolTip`, so a subtitle never replaces it.
 */
export function menuPayload(list, { checks = false } = {}) {
  return (Array.isArray(list) ? list : []).filter(Boolean).map((item) => {
    if (item.separator) return { separator: true };
    const reason = disabledReasonOf(item);
    const entry = {
      id: String(item.id ?? ''),
      title: `${!checks && item.checked ? '✓ ' : ''}${item.title ?? ''}${reason ? ` — ${reason}` : ''}`,
      enabled: item.header ? false : item.enabled !== false,
    };
    if (reason) entry.toolTip = reason;
    if (checks && item.checked) entry.checked = true;
    if (checks && item.header) entry.header = true;
    const subtitle = item.header ? '' : cleanText(item.subtitle, MENU_SUBTITLE_MAX);
    if (subtitle) entry.subtitle = subtitle;
    return entry;
  });
}

/**
 * Show a menu. items: [{ id, title, subtitle, checked, enabled, disabledReason, separator, header, onSelect }]. anchor:
 * an event or element. A disabled item with a disabledReason names it after its title ("Archive board… — The default
 * board stays"), and passes it as the native item's toolTip. `subtitle` is a second line (native subtitle; drawn under
 * the title in the DOM fallback). Resolves the chosen id (after calling its onSelect), or null.
 */
export async function showMenu(items, anchor) {
  const list = (Array.isArray(items) ? items : []).filter(Boolean);
  if (!list.length) return null;
  let choice = null;
  if (nativeMenuAvailable()) {
    const payload = menuPayload(list, { checks: menuChecksSupported() });
    try {
      choice = await globalThis.HSNative.call('menu.popup', { items: payload, ...menuPosition(anchor) });
    } catch (error) {
      console.warn('Capiz kit: the menu could not be shown', error);
      choice = null;
    }
  } else {
    choice = await domMenu(list, anchor);
  }
  if (choice === null || choice === undefined) return null;
  const picked = list.find((item) => !item.separator && String(item.id) === String(choice));
  if (picked && typeof picked.onSelect === 'function') {
    try { await picked.onSelect(picked.id); } catch (error) { console.warn('Capiz kit: menu action failed', error); }
  }
  return picked ? picked.id : null;
}

function domMenu(items, anchor) {
  return new Promise((resolve) => {
    const pos = menuPosition(anchor);
    const menu = h('div', { class: 'hs-k-menu hs-ui', role: 'menu', style: { left: `${pos.x || 20}px`, top: `${pos.y || 20}px` } });
    const close = (value) => {
      doc().removeEventListener('mousedown', outside, true);
      doc().removeEventListener('keydown', keys, true);
      menu.remove();
      resolve(value);
    };
    const outside = (event) => { if (!menu.contains(event.target)) close(null); };
    const keys = (event) => { if (event.key === 'Escape') { event.preventDefault(); close(null); } };
    for (const item of items) {
      if (item.separator) { menu.append(h('div', { class: 'hs-k-menu-sep', role: 'separator' })); continue; }
      if (item.header) { menu.append(h('div', { class: 'hs-k-menu-head', text: item.title })); continue; }
      const reason = disabledReasonOf(item);
      const subtitle = cleanText(item.subtitle, MENU_SUBTITLE_MAX);
      menu.append(h('button', {
        class: ['hs-k-menu-item', item.checked && 'is-checked', subtitle && 'has-subtitle'],
        role: item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem',
        aria: item.checked !== undefined ? { checked: String(Boolean(item.checked)), description: reason || null } : { description: reason || null },
        disabled: item.enabled === false,
        title: reason || undefined,
        on: { click: () => close(item.id) },
      }, h('span', { class: 'hs-k-menu-check' }, item.checked ? icon('check', { size: 12 }) : null),
        h('span', { class: 'hs-k-menu-text' }, h('span', { class: 'hs-k-menu-title' }, h('span', { text: item.title }), reason ? h('span', { class: 'hs-k-menu-reason', text: reason }) : null),
          subtitle ? h('span', { class: 'hs-k-menu-subtitle', text: subtitle }) : null)));
    }
    doc().body.append(menu);
    const rect = menu.getBoundingClientRect();
    if (rect.right > innerWidth - 8) menu.style.left = `${Math.max(8, innerWidth - rect.width - 8)}px`;
    if (rect.bottom > innerHeight - 8) menu.style.top = `${Math.max(8, innerHeight - rect.height - 8)}px`;
    setTimeout(() => {
      doc().addEventListener('mousedown', outside, true);
      doc().addEventListener('keydown', keys, true);
      menu.querySelector('button:not(:disabled)')?.focus();
    }, 0);
  });
}

/** Attach a right-click menu to an element. items: () => [...] | [...] (same shape as showMenu). */
export function contextMenu(element, items) {
  const target = elOf(element);
  if (!target) return () => {};
  const handler = (event) => {
    const list = typeof items === 'function' ? items(event) : items;
    if (!list || !list.length) return;
    event.preventDefault();
    event.stopPropagation();
    void showMenu(list, event);
  };
  target.addEventListener('contextmenu', handler);
  return () => target.removeEventListener('contextmenu', handler);
}

// ---------------------------------------------------------------------------------------------------------------
// Buttons, switches, segmented controls, search, pop-ups, filters

function setTip(node, text) {
  if (text) node.title = text;
  else node.removeAttribute('title');
}

// A toolbar control whose value changed (popup, filter menu, foldable segmented): the page frame recounts the active
// filters shown on its folded compact "Filter" button.
function noteFilterChange(node) {
  try { node.dispatchEvent(new CustomEvent('hs-k-filterchange', { bubbles: true })); } catch { /* no DOM events */ }
}

/** A push button (DESIGN §4.1). kind: primary | secondary | plain | destructive; size: small | regular | large. */
export function button({ label = '', kind = 'secondary', size = 'regular', icon: glyph, onClick, disabled = false, disabledReason = '', busy = false, title = '', ariaLabel, className = '' } = {}) {
  const glyphSlot = h('span', { class: 'hs-k-btn-glyph' });
  const text = h('span', { class: 'hs-k-btn-label', text: label });
  // className: page hook classes that survive every set() (render rewrites the kit's own classes; memgraph hook 3).
  const extraClasses = [].concat(className || []).flatMap((value) => String(value || '').split(/\s+/)).filter(Boolean);
  const node = h('button', { class: ['hs-k-btn', `is-${kind}`, `is-${size}`, ...extraClasses] }, glyphSlot, text);
  if (ariaLabel || (!label && title)) node.setAttribute('aria-label', ariaLabel || title);
  let state = { label, kind, glyph, disabled: Boolean(disabled), reason: disabledReason, busy: Boolean(busy), title };
  const render = () => {
    node.className = ['hs-k-btn', `is-${state.kind}`, `is-${size}`, state.busy && 'is-busy', !state.label && 'is-icon-only', ...extraClasses].filter(Boolean).join(' ');
    text.textContent = state.label;
    text.hidden = !state.label;
    glyphSlot.replaceChildren(...(state.busy ? [spinner({ size: 12 })] : (state.glyph ? [icon(state.glyph, { size: 14 })] : [])));
    glyphSlot.hidden = !state.busy && !state.glyph;
    node.disabled = state.disabled;
    node.setAttribute('aria-busy', String(state.busy));
    if (state.disabled && state.reason) node.setAttribute('aria-description', state.reason);
    else node.removeAttribute('aria-description');
    setTip(node, state.disabled && state.reason ? state.reason : state.title);
  };
  node.addEventListener('click', (event) => {
    if (state.busy || state.disabled) { event.preventDefault(); return; }
    if (typeof onClick === 'function') onClick(event, handle);
  });
  const handle = {
    el: node,
    set(partial = {}) {
      if ('label' in partial) state.label = partial.label;
      if ('kind' in partial) state.kind = partial.kind;
      if ('icon' in partial) state.glyph = partial.icon;
      if ('disabled' in partial) state.disabled = Boolean(partial.disabled);
      if ('disabledReason' in partial) state.reason = partial.disabledReason;
      if ('busy' in partial) state.busy = Boolean(partial.busy);
      if ('title' in partial) state.title = partial.title;
      render();
    },
    setLabel(value) { handle.set({ label: value }); },
    setBusy(on) { handle.set({ busy: on }); },
    setDisabled(on, reason = '') { handle.set({ disabled: on, disabledReason: reason }); },
    get disabled() { return state.disabled; },
    click() { node.click(); },
  };
  render();
  return handle;
}

/**
 * A Mac pill switch with optimistic flip and roll-back (DESIGN §4.2). onChange: async (next) => void; throw to roll back.
 * showLabel: the label is drawn as visible text next to the switch (clicking it flips the switch too); `el` is then the
 * labelled wrapper and `switchEl` the switch itself. errorTitle(error): the roll-back toast's title (default kit.errorTitle).
 */
export function toggle({ checked = false, onChange, label = '', disabled = false, disabledReason = '', id, showLabel = false, errorTitle: titleFor = null } = {}) {
  const knob = h('span', { class: 'hs-k-switch-knob' });
  const visibleLabel = Boolean(showLabel && label);
  const labelId = visibleLabel ? `hsSwitch${Math.random().toString(36).slice(2, 8)}` : null;
  const node = h('button', {
    class: 'hs-k-switch',
    role: 'switch',
    id,
    aria: { checked: String(Boolean(checked)), label: visibleLabel ? null : (label || null), labelledby: labelId },
  }, knob);
  const labelText = visibleLabel ? h('span', { class: 'hs-k-switch-text', id: labelId, text: label }) : null;
  const wrapper = visibleLabel ? h('label', { class: 'hs-k-switch-label' }, node, labelText) : null;
  let state = { checked: Boolean(checked), disabled: Boolean(disabled), reason: disabledReason, pending: false };
  const render = () => {
    node.setAttribute('aria-checked', String(state.checked));
    node.classList.toggle('is-on', state.checked);
    node.classList.toggle('is-pending', state.pending);
    node.disabled = state.disabled;
    node.setAttribute('aria-busy', String(state.pending));
    knob.replaceChildren(...(state.pending ? [spinner({ size: 8 })] : []));
    setTip(node, state.disabled && state.reason ? state.reason : '');
    if (state.disabled && state.reason) node.setAttribute('aria-description', state.reason); else node.removeAttribute('aria-description');
    if (wrapper) { wrapper.classList.toggle('is-disabled', state.disabled); setTip(wrapper, state.disabled && state.reason ? state.reason : ''); }
  };
  node.addEventListener('click', async () => {
    if (state.disabled || state.pending) return;
    const previous = state.checked;
    const next = !previous;
    state.checked = next;
    if (typeof onChange !== 'function') { render(); return; }
    let result;
    try {
      result = onChange(next, handle);
    } catch (error) {
      rollBack(previous, error);
      return;
    }
    if (result && typeof result.then === 'function') {
      state.pending = true;
      render();
      try {
        await result;
        state.pending = false;
        render();
      } catch (error) {
        state.pending = false;
        rollBack(previous, error);
      }
    } else {
      render();
    }
  });
  function rollBack(previous, error) {
    state.checked = previous;
    render();
    node.classList.remove('is-shaking');
    void node.offsetWidth;
    node.classList.add('is-shaking');
    setTimeout(() => node.classList.remove('is-shaking'), 400);
    if (!isAbort(error)) {
      let title = '';
      try { title = typeof titleFor === 'function' ? String(titleFor(error) || '') : ''; } catch { title = ''; }
      toast({ kind: 'error', title: title || errorTitle(error), detail: error?.message || '' });
    }
  }
  const handle = {
    el: wrapper || node,
    switchEl: node,
    get checked() { return state.checked; },
    set(value) { state.checked = Boolean(value); render(); },
    setDisabled(on, reason = '') { state.disabled = Boolean(on); state.reason = reason; render(); },
    setPending(on) { state.pending = Boolean(on); render(); },
  };
  render();
  return handle;
}

/**
 * A segmented control: tabs (role tablist, arrow keys) or a filter (role radiogroup). foldable: in a page frame's
 * toolbar it folds into the compact "Filter" menu like a pop-up (section(); memgraph hook 4).
 */
export function segmented({ items = [], value, onChange, role = 'tablist', ariaLabel = '', foldable = false } = {}) {
  const node = h('div', { class: ['hs-k-seg', foldable && 'is-foldable'], role, aria: { label: ariaLabel || null } });
  const itemRole = role === 'tablist' ? 'tab' : 'radio';
  let current = value ?? items[0]?.id;
  const initial = current;
  let list = items.slice();
  const buttons = new Map();
  const render = () => {
    node.replaceChildren();
    buttons.clear();
    for (const item of list) {
      const count = h('span', { class: 'hs-k-seg-count', text: item.count === undefined || item.count === null ? '' : fmt.num(item.count) });
      count.hidden = item.count === undefined || item.count === null;
      const btn = h('button', {
        class: 'hs-k-seg-item',
        role: itemRole,
        dataset: { id: item.id },
        disabled: Boolean(item.disabled),
        on: { click: () => select(item.id, true) },
      }, h('span', { class: 'hs-k-seg-label', text: item.title }), count);
      buttons.set(item.id, btn);
      node.append(btn);
    }
    sync();
  };
  const sync = () => {
    for (const [id, btn] of buttons) {
      const on = id === current;
      btn.classList.toggle('is-selected', on);
      btn.setAttribute(itemRole === 'tab' ? 'aria-selected' : 'aria-checked', String(on));
      btn.tabIndex = on ? 0 : -1;
    }
    if (foldable) noteFilterChange(node);
  };
  const select = (id, fromUser) => {
    if (!buttons.has(id)) return;
    const changed = id !== current;
    current = id;
    sync();
    if (fromUser && changed && typeof onChange === 'function') onChange(id);
  };
  node.addEventListener('keydown', (event) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const enabled = list.filter((item) => !item.disabled);
    if (!enabled.length) return;
    let index = enabled.findIndex((item) => item.id === current);
    const rtl = getComputedStyle(node).direction === 'rtl';
    if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = enabled.length - 1;
    else {
      const forward = (event.key === 'ArrowRight') !== rtl;
      index = (index + (forward ? 1 : -1) + enabled.length) % enabled.length;
    }
    event.preventDefault();
    const next = enabled[index].id;
    select(next, true);
    buttons.get(next)?.focus();
  });
  render();
  return {
    el: node,
    get value() { return current; },
    set(id) { select(id, false); },
    setCount(id, n) {
      const item = list.find((entry) => entry.id === id);
      if (item) { item.count = n; const btn = buttons.get(id); const count = btn?.querySelector('.hs-k-seg-count'); if (count) { count.hidden = n === undefined || n === null; count.textContent = count.hidden ? '' : fmt.num(n); } }
    },
    setItems(next) { list = next.slice(); if (!list.some((item) => item.id === current)) current = list[0]?.id; render(); },
    foldable: Boolean(foldable),
    // The compact frame's "Filter" menu shows this control as one section with a check on the current segment.
    section() {
      return {
        title: ariaLabel || '',
        items: list.filter((item) => !item.disabled).map((item) => ({ id: item.id, title: item.title, checked: item.id === current })),
        active: current !== initial ? 1 : 0,
        pick(id) { select(id, true); },
      };
    },
  };
}

/** A search field: 200 ms debounce, Esc clears (then blurs), clear ✕ when non-empty (DESIGN §4.4). */
export function searchField({ placeholder = '', value = '', onInput, debounceMs = 200, onSubmit, ariaLabel = '' } = {}) {
  const input = h('input', {
    class: 'hs-k-search-input',
    type: 'search',
    placeholder,
    value,
    attrs: { spellcheck: 'false', autocomplete: 'off', autocorrect: 'off', 'aria-label': ariaLabel || placeholder || c('search') },
  });
  const clearButton = h('button', { class: 'hs-k-search-clear', aria: { label: c('clearSearch') }, tabIndex: -1 }, icon('close', { size: 10 }));
  const node = h('div', { class: 'hs-k-search', role: 'search' }, icon('search', { size: 13 }), input, clearButton);
  let timer = 0;
  const syncClear = () => { clearButton.hidden = !input.value; node.classList.toggle('has-value', Boolean(input.value)); };
  const emit = (immediate = false) => {
    clearTimeout(timer);
    const fire = () => { if (typeof onInput === 'function') onInput(input.value); };
    if (immediate || !debounceMs) fire(); else timer = setTimeout(fire, debounceMs);
  };
  input.addEventListener('input', () => { syncClear(); emit(); });
  input.addEventListener('keydown', (event) => {
    // A key that belongs to an input method (Japanese, Chinese) is none for the field.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      if (input.value) { event.preventDefault(); event.stopPropagation(); input.value = ''; syncClear(); emit(true); }
      else input.blur();
    } else if (event.key === 'Enter' && typeof onSubmit === 'function') {
      event.preventDefault();
      emit(true);
      onSubmit(input.value);
    }
  });
  clearButton.addEventListener('click', () => { input.value = ''; syncClear(); emit(true); input.focus(); });
  syncClear();
  return {
    el: node,
    input,
    get value() { return input.value; },
    set(text) { input.value = String(text ?? ''); syncClear(); },
    focus() { input.focus(); try { input.select(); } catch { /* ignore */ } },
    clear() { input.value = ''; syncClear(); emit(true); },
  };
}

/**
 * A Mac pop-up button ("Sort: Name ▾") over a native menu with check marks (DESIGN §4.5). countsAsFilter: a value other
 * than the first one given counts as an active filter on the folded compact "Filter" button (pass false for Sort).
 * Items may carry `disabledReason` (shown next to a disabled item's title) and `subtitle` (Stage 3: a second line, passed
 * to the native menu and drawn in the DOM fallback; DESIGN-3 §10.2 friendly model names).
 */
export function popup({ label = '', items = [], value, onChange, prefix = '', ariaLabel = '', icon: glyph, countsAsFilter = true } = {}) {
  let list = items.slice();
  let current = value;
  const initial = value;
  const text = h('span', { class: 'hs-k-popup-label' });
  const node = h('button', { class: 'hs-k-popup', aria: { haspopup: 'menu' } },
    glyph ? icon(glyph, { size: 13 }) : null, text, icon('chevron-updown', { size: 10 }));
  const render = () => {
    const picked = list.find((item) => !item.separator && item.id === current);
    const shown = picked ? picked.title : label;
    text.textContent = prefix && picked ? `${prefix} ${shown}` : shown;
    // The accessible name always contains the visible value (WCAG 2.5.3): "Agent: bumble", "Sort: Recommended".
    const name = prefix && picked ? text.textContent
      : `${ariaLabel || label || prefix}${picked && picked.title !== (ariaLabel || label) ? `: ${picked.title}` : ''}`;
    node.setAttribute('aria-label', name.trim());
    noteFilterChange(node);
  };
  node.addEventListener('click', async (event) => {
    const choice = await showMenu(list.map((item) => (item.separator ? item : { ...item, checked: item.checked ?? (item.id === current) })), event.currentTarget ? node : event);
    if (choice === null || choice === undefined || choice === current) return;
    current = choice;
    render();
    if (typeof onChange === 'function') onChange(choice);
  });
  render();
  return {
    el: node,
    get value() { return current; },
    set(next) { current = next; render(); },
    setItems(next) { list = next.slice(); render(); },
    setDisabled(on, reason = '') { node.disabled = Boolean(on); setTip(node, on ? reason : ''); },
    // Capiz: lets a compact page frame fold this pop-up into its single "Filter" menu (DESIGN §3.3).
    section() {
      return {
        title: label || prefix || '',
        items: list.filter((item) => !item.separator && !item.header).map((item) => ({ id: item.id, title: item.title, subtitle: item.subtitle, checked: item.id === current, enabled: item.enabled, disabledReason: item.disabledReason })),
        active: countsAsFilter && current !== initial ? 1 : 0,
        pick(id) {
          if (id === current) return;
          current = id;
          render();
          if (typeof onChange === 'function') onChange(id);
        },
      };
    },
  };
}

/** A "Filter" pop-up of boolean filters with checks, a count when active and a Clear button (DESIGN §3.3). */
export function filterMenu({ label = c('filter'), items = [], onChange } = {}) {
  const state = new Map(items.map((item) => [item.id, Boolean(item.checked)]));
  const count = h('span', { class: 'hs-k-filter-count' });
  const trigger = h('button', { class: 'hs-k-popup is-filter', aria: { haspopup: 'menu' } }, icon('filter', { size: 13 }), h('span', { class: 'hs-k-popup-label', text: label }), count, icon('chevron-updown', { size: 10 }));
  const clear = h('button', { class: 'hs-k-btn is-plain is-small hs-k-filter-clear', text: c('clear') });
  const node = h('div', { class: 'hs-k-filter' }, trigger, clear);
  const active = () => [...state.values()].filter(Boolean).length;
  const render = () => {
    const n = active();
    count.textContent = n ? String(n) : '';
    count.hidden = !n;
    clear.hidden = !n;
    trigger.classList.toggle('is-active', n > 0);
    trigger.setAttribute('aria-label', n ? `${label}, ${n}` : label);
    noteFilterChange(node);
  };
  trigger.addEventListener('click', async () => {
    const choice = await showMenu(items.map((item) => ({ id: item.id, title: item.title, checked: state.get(item.id) })), trigger);
    if (choice === null) return;
    const next = !state.get(choice);
    state.set(choice, next);
    render();
    if (typeof onChange === 'function') onChange(choice, next);
  });
  clear.addEventListener('click', () => {
    for (const [id, on] of state) {
      if (!on) continue;
      state.set(id, false);
      if (typeof onChange === 'function') onChange(id, false);
    }
    render();
  });
  render();
  return {
    el: node,
    set(id, checked) { state.set(id, Boolean(checked)); render(); },
    activeCount: active,
    get values() { return Object.fromEntries(state); },
    section() {
      return {
        title: label,
        items: items.map((item) => ({ id: item.id, title: item.title, checked: state.get(item.id) })),
        active: active(),
        pick(id) {
          const next = !state.get(id);
          state.set(id, next);
          render();
          if (typeof onChange === 'function') onChange(id, next);
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Badges, dots, capsules

/** A badge (DESIGN §4.8). tone: neutral | accent | ok | warn | danger. */
export function badge({ text = '', tone = 'neutral', dot = false, title = '' } = {}) {
  return h('span', { class: ['hs-k-badge', `is-${tone}`, dot && 'has-dot'], title: title || undefined }, dot ? h('span', { class: 'hs-k-badge-dot', attrs: { 'aria-hidden': 'true' } }) : null, String(text));
}

/**
 * A status dot with its label (no colour-only meaning). pulse = live. labelHidden: the label is the dot's accessible
 * name and tooltip instead of visible text (a row's narrow leading slot; P-tools hook 3).
 */
export function statusDot({ tone = 'neutral', pulse = false, label = '', labelHidden = false } = {}) {
  if (labelHidden && label) {
    return h('span', { class: ['hs-k-status', `is-${tone}`, pulse && 'is-live', 'is-label-hidden'], role: 'img', title: label, aria: { label } },
      h('span', { class: 'hs-k-status-dot', attrs: { 'aria-hidden': 'true' } }));
  }
  return h('span', { class: ['hs-k-status', `is-${tone}`, pulse && 'is-live'] },
    h('span', { class: 'hs-k-status-dot', attrs: { 'aria-hidden': 'true' } }),
    label ? h('span', { class: 'hs-k-status-label', text: label }) : null);
}

/** A header capsule ("Read-only test", "Offline", "Needs newer Hermes"). */
export function capsule({ text = '', tone = 'neutral' } = {}) {
  return h('span', { class: ['hs-k-capsule', `is-${tone}`], text });
}

// ---------------------------------------------------------------------------------------------------------------
// Page frame (DESIGN §3)

function scopeControl(scopeOption) {
  if (!scopeOption) return null;
  const mode = typeof scopeOption === 'string' ? scopeOption : (scopeOption.mode || 'profile');
  if (mode === 'shared' || mode === 'machine' || mode === 'gateway') {
    const text = mode === 'shared' ? c('sharedScope') : mode === 'machine' ? c('machineScope') : c('gatewayScope');
    return { el: h('span', { class: 'hs-k-scope-static' }, icon(mode === 'shared' ? 'agents' : 'cpu', { size: 13 }), h('span', { text })), dispose() {} };
  }
  const store = typeof scopeOption === 'object' && typeof scopeOption.get === 'function' ? scopeOption : hermes.scope;
  const allowAll = mode === 'profile-or-all';
  const itemsFor = () => {
    const names = hermes.profiles();
    const list = names.map((name) => ({ id: name, title: name }));
    if (allowAll) return [{ id: 'all', title: c('allAgents') }, { separator: true }, ...list];
    return list;
  };
  const control = popup({ label: c('scopeLabel'), items: itemsFor(), value: store.get(), icon: allowAll && store.get() === 'all' ? 'agents' : 'person', ariaLabel: c('scopeLabel'), onChange: (id) => store.set(id) });
  control.el.classList.add('hs-k-scope');
  const refresh = () => { control.setItems(itemsFor()); control.set(store.get()); };
  const off = typeof store.onChange === 'function' ? store.onChange((next) => { control.setItems(itemsFor()); control.set(next); }) : () => {};
  // rev-web-2: the list follows the agents Hermes serves (an agent created, renamed or deleted), not only scope changes.
  const onServed = (event) => { if (event?.detail?.profilesChanged) refresh(); };
  try { globalThis.addEventListener?.('hs:gateway-rediscovered', onServed); } catch { /* no window */ }
  return {
    el: control.el,
    refresh,
    dispose() {
      off();
      try { globalThis.removeEventListener?.('hs:gateway-rediscovered', onServed); } catch { /* ignore */ }
    },
  };
}

/**
 * An agent pop-up bound to a scope store (default: the shared agent scope) for a toolbar or a sheet on a machine-wide
 * page, whose header says "On this Mac" instead of showing a picker (DESIGN §2.7; rev-ux-7: System's Usage and Logs).
 * Returns { el, refresh(), dispose() }.
 */
export function scopePicker(store = hermes.scope) {
  return scopeControl({ mode: 'profile', get: () => store.get(), set: (name) => store.set(name), onChange: (fn) => store.onChange(fn) });
}

/**
 * The page frame: header (icon tile, title, capsules, subtitle, freshness; activity chip, agent scope, primary,
 * overflow), a sticky glass toolbar (tabs, search, filters) and the content area with an optional inspector.
 * Returns the FrameHandle of BUILD-PLAN §4.5 (+ watchScroll(el), setPrimary(opts), main, inspectorSlot).
 */
export function pageFrame({ page = '', title = '', subtitle = '', icon: glyph = 'spark', primary = null, actions = [], overflow = null, onOverflow = null,
  scope: scopeOption = null, tabs = null, tab = null, onTab = null, toolbar = null, onRefresh = null, layout = 'l1' } = {}) {
  const tile = h('span', { class: 'hs-k-tile', attrs: { 'aria-hidden': 'true' } }, icon(glyph, { size: 18 }));
  const titleEl = h('h1', { class: 'hs-k-title', tabIndex: -1, text: title });
  const capsules = h('span', { class: 'hs-k-capsules' });
  const subtitleEl = h('p', { class: 'hs-k-subtitle', text: subtitle });
  const freshText = h('span', { class: 'hs-k-fresh-text' });
  const fresh = h('button', { class: 'hs-k-fresh', hidden: true, aria: { label: c('refreshNow') } }, icon('refresh', { size: 11 }), freshText);
  const titles = h('div', { class: 'hs-k-titles' },
    h('div', { class: 'hs-k-title-row' }, titleEl, capsules),
    h('div', { class: 'hs-k-subtitle-row' }, subtitleEl, fresh));
  const activityChip = h('button', { class: 'hs-k-activity', hidden: true }, spinner({ size: 11 }), h('span', { class: 'hs-k-activity-text' }));
  const scopeHandle = scopeControl(scopeOption);
  const primarySlot = h('span', { class: 'hs-k-primary-slot' });
  const actionSlot = h('span', { class: 'hs-k-actions-slot' });
  const overflowButton = overflow ? button({ icon: 'more', kind: 'secondary', title: c('moreActions'), ariaLabel: c('moreActions') }) : null;
  const right = h('div', { class: 'hs-k-head-right' }, activityChip, scopeHandle?.el, actionSlot, primarySlot, overflowButton?.el);
  const header = h('header', { class: 'hs-k-header' }, tile, titles, right);
  const tabsSlot = h('div', { class: 'hs-k-toolbar-tabs' });
  const toolSlot = h('div', { class: 'hs-k-toolbar-tools' });
  const toolbarEl = h('div', { class: 'hs-k-toolbar', role: 'toolbar', aria: { label: title || null } }, tabsSlot, toolSlot);
  const banners = h('div', { class: 'hs-k-banners' });
  const body = h('div', { class: 'hs-k-body', tabIndex: -1 });
  const inspectorSlot = h('aside', { class: 'hs-k-inspector', hidden: true });
  const main = h('div', { class: 'hs-k-main' }, body, inspectorSlot);
  const root = h('section', { class: ['hs-k-frame', 'hs-ui'], dataset: { page, layout } }, banners, header, toolbarEl, main);

  let tabsControl = null;
  let freshAt = null;
  let freshTimer = 0;
  const readOnlyCapsule = capsule({ text: c('readOnlyCapsule'), tone: 'readonly' });
  let extraCapsules = [];

  const renderCapsules = () => {
    capsules.replaceChildren(...(hermes.readOnly ? [readOnlyCapsule] : []), ...extraCapsules.map((item) => capsule(item)));
    capsules.hidden = !capsules.childNodes.length;
  };
  const renderFresh = () => {
    if (freshAt === 'updating') { fresh.hidden = false; freshText.textContent = c('updating'); fresh.classList.add('is-updating'); return; }
    fresh.classList.remove('is-updating');
    if (!freshAt) { fresh.hidden = true; return; }
    fresh.hidden = false;
    freshText.textContent = c('updatedAgo', { time: fmt.relTime(freshAt) });
  };
  fresh.addEventListener('click', () => {
    if (typeof onRefresh === 'function') onRefresh();
    else globalThis.Capiz?.command?.('page-refresh', {});
  });
  const setTabs = (list, current = null) => {
    tabsSlot.replaceChildren();
    tabsControl = null;
    if (Array.isArray(list) && list.length) {
      tabsControl = segmented({ items: list, value: current ?? list[0].id, ariaLabel: title, onChange: (id) => { if (typeof onTab === 'function') onTab(id); } });
      tabsSlot.append(tabsControl.el);
    }
    tabsSlot.hidden = !tabsControl;
    syncToolbar();
  };
  // Below 760 px of page width the pop-ups fold into one "Filter" menu with a section per pop-up (DESIGN §3.3).
  let foldable = [];
  const foldedCount = h('span', { class: 'hs-k-filter-count', hidden: true });
  const folded = h('button', { class: 'hs-k-popup hs-k-folded', aria: { haspopup: 'menu', label: c('filter') } },
    icon('filter', { size: 13 }), h('span', { class: 'hs-k-popup-label', text: c('filter') }), foldedCount, icon('chevron-updown', { size: 10 }));
  // The folded button counts the active filters of every folded control, like the Filter pop-up does (Market hook 5).
  const renderFolded = () => {
    let n = 0;
    for (const handle of foldable) {
      try { n += Math.max(0, Number(handle.section()?.active) || 0); } catch { /* a control without counts */ }
    }
    foldedCount.textContent = n ? fmt.num(n) : '';
    foldedCount.hidden = !n;
    folded.classList.toggle('is-active', n > 0);
    folded.setAttribute('aria-label', n ? `${c('filter')}, ${n}` : c('filter'));
  };
  folded.addEventListener('click', async () => {
    const items = [];
    foldable.forEach((handle, index) => {
      const section = handle.section();
      if (!section.items.length) return;
      if (items.length) items.push({ separator: true });
      if (section.title) items.push({ id: `h${index}`, title: section.title, header: true });
      for (const item of section.items) items.push({ ...item, id: `${index}:${item.id}` });
    });
    const choice = await showMenu(items, folded);
    if (!choice || !String(choice).includes(':')) return;
    const [index, ...rest] = String(choice).split(':');
    const handle = foldable[Number(index)];
    const section = handle?.section();
    const picked = section?.items.find((item) => String(item.id) === rest.join(':'));
    if (picked) section.pick(picked.id);
    renderFolded();
  });
  const setToolbar = (nodes) => {
    const list = [].concat(nodes || []).filter(Boolean);
    foldable = list.filter((item) => item && typeof item.section === 'function' && item.foldable !== false);
    toolSlot.replaceChildren(...list.map(elOf).filter(Boolean), ...(foldable.length ? [folded] : []));
    renderFolded();
    syncToolbar();
  };
  toolSlot.addEventListener('hs-k-filterchange', () => renderFolded());
  const syncToolbar = () => { toolbarEl.hidden = tabsSlot.hidden && !toolSlot.childNodes.length; };
  const setPrimary = (opts) => {
    primarySlot.replaceChildren();
    if (!opts) return null;
    const handle = opts.el instanceof Node ? opts : button({ kind: 'primary', ...opts });
    // The compact header shows only the glyph, so the label stays the accessible name, and a tooltip names it for the
    // pointer too (f0fix UX-11).
    if (!(opts.el instanceof Node) && opts.label && opts.icon) {
      if (!handle.el.hasAttribute('aria-label')) handle.el.setAttribute('aria-label', opts.label);
      // Through the button's own state, so a later setDisabled(false) keeps it (integ-matrix-b: Kanban lost it).
      if (!handle.el.getAttribute('title')) {
        if (typeof handle.set === 'function') handle.set({ title: opts.label }); else handle.el.setAttribute('title', opts.label);
      }
    }
    primarySlot.append(handle.el);
    if (hermes.readOnly && opts.write !== false && !(opts.el instanceof Node)) disableForReadOnly(handle);
    return handle;
  };
  const primaryHandle = setPrimary(primary);
  actionSlot.replaceChildren(...[].concat(actions || []).map(elOf).filter(Boolean));
  if (overflowButton) {
    overflowButton.el.addEventListener('click', async (event) => {
      const items = typeof overflow === 'function' ? overflow() : overflow;
      const choice = await showMenu(items, overflowButton.el || event);
      if (choice !== null && typeof onOverflow === 'function') onOverflow(choice);
    });
  }

  // Header collapse after 48 px of scroll; toolbar glass once content scrolls under it.
  const watched = new Set();
  const onScroll = (event) => {
    const top = event.currentTarget.scrollTop;
    root.classList.toggle('is-scrolled', top > 0);
    root.classList.toggle('is-collapsed', top > 48);
  };
  const watchScroll = (element) => {
    const target = elOf(element);
    if (!target || watched.has(target)) return () => {};
    watched.add(target);
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => { target.removeEventListener('scroll', onScroll); watched.delete(target); };
  };
  watchScroll(body);

  // Inspector docking: docked when the content area is ≥ 880 px wide, overlay below. The header compacts on its own
  // width (icon-only primary and Activity chip, no freshness note), so the 900 px window and the narrow drawer layout
  // agree (f0fix UX-11).
  // The width classes are applied after the observer callback (next frame; a timer while the window is hidden), and a
  // hidden page's zero width is ignored: toggling them inside the callback resized the observed header and main again
  // and WebKit logged "ResizeObserver loop completed with undelivered notifications" on every re-show (P-memgraph
  // hook 6).
  let resizeObserver = null;
  const widths = { main: 0, header: 0 };
  let sizeTimer = 0;
  let sizeFrame = 0;
  const applyWidths = () => {
    if (sizeFrame) globalThis.cancelAnimationFrame?.(sizeFrame);
    clearTimeout(sizeTimer);
    sizeTimer = 0;
    sizeFrame = 0;
    if (widths.main > 0) {
      root.classList.toggle('is-narrow', widths.main < 880);
      root.classList.toggle('is-compact', widths.main < 760);
    }
    if (widths.header > 0) root.classList.toggle('is-compact-head', widths.header < 820);
  };
  const scheduleWidths = () => {
    if (sizeTimer || sizeFrame) return;
    // Next frame when the window is visible; the timer also covers a hidden window, where frames may not run.
    if (typeof globalThis.requestAnimationFrame === 'function' && doc()?.visibilityState !== 'hidden') sizeFrame = globalThis.requestAnimationFrame(applyWidths);
    sizeTimer = setTimeout(applyWidths, sizeFrame ? 100 : 0);
  };
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = entry.contentRect?.width ?? entry.target.clientWidth;
        if (!(width > 0)) continue; // a hidden page keeps its last layout
        if (entry.target === main) widths.main = width;
        else if (entry.target === header) widths.header = width;
      }
      scheduleWidths();
    });
    resizeObserver.observe(main);
    resizeObserver.observe(header);
  }

  const offReadOnly = (() => {
    const fn = () => renderCapsules();
    globalThis.addEventListener?.('hs:readonly-preview', fn);
    return () => globalThis.removeEventListener?.('hs:readonly-preview', fn);
  })();

  freshTimer = setInterval(() => { if (freshAt && freshAt !== 'updating' && root.isConnected) renderFresh(); }, 30_000);

  setTabs(tabs, tab);
  setToolbar(toolbar);
  renderCapsules();

  const handle = {
    root,
    el: root,
    header,
    toolbar: toolbarEl,
    toolbarTools: toolSlot,
    body,
    main,
    inspectorSlot,
    banners,
    primary: primaryHandle,
    titleEl,
    setTitle(text) { titleEl.textContent = String(text ?? ''); toolbarEl.setAttribute('aria-label', String(text ?? '')); },
    setSubtitle(text) { subtitleEl.textContent = String(text ?? ''); },
    setIcon(name) { tile.replaceChildren(icon(name, { size: 18 })); },
    setFreshness(value) { freshAt = value === 'updating' ? 'updating' : (value ? value : null); renderFresh(); },
    setTabs(list, current) { setTabs(list, current); },
    setTab(id) { tabsControl?.set(id); },
    setTabCount(id, n) { tabsControl?.setCount(id, n); },
    setToolbar,
    setPrimary(opts) { handle.primary = setPrimary(opts); return handle.primary; },
    setActions(nodes) { actionSlot.replaceChildren(...[].concat(nodes || []).map(elOf).filter(Boolean)); },
    setCapsules(list) { extraCapsules = Array.isArray(list) ? list.filter(Boolean) : []; renderCapsules(); },
    setActivity(count, onClick, label) {
      const n = Number(count) || 0;
      activityChip.hidden = n <= 0;
      const text = label || c('activity', { count: n });
      activityChip.querySelector('.hs-k-activity-text').textContent = text;
      // The compact header shows only the spinner: the label stays the chip's name and tooltip (f0fix UX-11).
      activityChip.setAttribute('aria-label', text);
      activityChip.title = text;
      activityChip.onclick = typeof onClick === 'function' ? onClick : null;
    },
    showBanner({ tone = 'info', text = '', action = null } = {}) {
      const glyphName = tone === 'danger' ? 'error' : tone === 'warn' ? 'warning' : tone === 'ok' ? 'check' : 'info';
      const actionButton = action ? button({ label: action.label, kind: 'secondary', size: 'small', onClick: () => action.onClick?.() }) : null;
      const closeButton = h('button', { class: 'hs-k-banner-close', aria: { label: c('close') } }, icon('close', { size: 10 }));
      const node = h('div', { class: ['hs-k-banner', `is-${tone}`], role: tone === 'danger' || tone === 'warn' ? 'alert' : 'status' },
        icon(glyphName, { size: 14 }), h('span', { class: 'hs-k-banner-text', text }), actionButton?.el, closeButton);
      const close = () => node.remove();
      closeButton.addEventListener('click', close);
      banners.append(node);
      return close;
    },
    setLayout(id) { root.dataset.layout = ['l1', 'l2', 'l3', 'l4', 'l5'].includes(id) ? id : 'l1'; },
    watchScroll,
    refreshScope() { scopeHandle?.refresh?.(); },
    dispose() {
      clearInterval(freshTimer);
      clearTimeout(sizeTimer);
      if (sizeFrame) globalThis.cancelAnimationFrame?.(sizeFrame);
      resizeObserver?.disconnect();
      scopeHandle?.dispose?.();
      offReadOnly();
    },
  };
  handle.setLayout(layout);
  return handle;
}

/**
 * Add a tab module's stylesheet once (keyed by its absolute href, `link[data-hs-tab-css]`, the same key the pages'
 * own loaders use). Resolves when it loaded or failed; a stylesheet that failed is removed again, so a later show
 * retries it instead of keeping a dead link until reload (P-memory hook 3).
 */
export function loadTabStylesheet(href) {
  const d = doc();
  if (!d || !href) return Promise.resolve(false);
  const existing = d.querySelector(`link[data-hs-tab-css="${CSS.escape(href)}"]`);
  if (existing) return existing.dataset.hsState === 'loading' ? existing.hsReady || Promise.resolve(true) : Promise.resolve(true);
  const link = d.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.hsTabCss = href;
  link.dataset.hsState = 'loading';
  link.hsReady = new Promise((resolve) => {
    const settle = (ok) => {
      if (link.dataset.hsState !== 'loading') return;
      if (ok) link.dataset.hsState = 'ready';
      else link.remove();
      resolve(ok);
    };
    link.onload = () => settle(true);
    link.onerror = () => settle(false);
    setTimeout(() => { if (link.dataset.hsState === 'loading') { link.dataset.hsState = 'ready'; resolve(true); } }, 1500);
  });
  d.head.append(link);
  return link.hsReady;
}

/** The stylesheets a tab module declares (`tab.css`, relative to the module), as absolute hrefs. */
function tabStylesheets(mod, moduleUrl) {
  const declared = mod?.tab?.css;
  if (!declared || !moduleUrl) return [];
  try { return [].concat(declared).map((file) => new URL(file, moduleUrl).href); } catch { return []; }
}

/**
 * Tabs whose content lives in separate modules (BUILD-PLAN §4.4). tabs: [{ id, title, load: () => import(...), url } |
 * { id, title, mount(root, ctx) }]. A failing import shows "This tab isn't built yet". A loaded module's `tab.css`
 * (relative to `url`, the module's absolute URL) is loaded before it mounts. Tab modules get a context whose prototype
 * is the page ctx (Object.create), so its getters (`signal`, `readOnly`) stay live; `frame` is added on top
 * (P-conn hook 2: a spread froze them).
 */
export function tabHost({ frame, ctx = {}, tabs = [] } = {}) {
  const handles = {};
  const panes = new Map();
  let current = null;
  // rev-web-4: hide() (the page left) cancels a show still waiting for its tab module, so a tab whose mount finishes
  // after the page was hidden is not shown (and does not start its polls) behind the chat or another page.
  let showSeq = 0;
  async function ensure(tabDef) {
    if (handles[tabDef.id]) return handles[tabDef.id];
    const pane = h('div', { class: 'hs-k-tabpane', role: 'tabpanel', dataset: { tab: tabDef.id }, hidden: true });
    panes.set(tabDef.id, pane);
    frame.body.append(pane);
    let handle;
    try {
      let mountFn = tabDef.mount;
      if (!mountFn && typeof tabDef.load === 'function') {
        const mod = await tabDef.load();
        mountFn = mod?.mountTab || mod?.mount;
        await Promise.all(tabStylesheets(mod, tabDef.url).map(loadTabStylesheet));
      }
      if (typeof mountFn !== 'function') throw new Error('No mountTab export');
      const tabCtx = Object.create(ctx && typeof ctx === 'object' ? ctx : {}, { frame: { value: frame, enumerable: true } });
      handle = await mountFn(pane, tabCtx);
    } catch (error) {
      console.warn(`Capiz: tab ${tabDef.id} could not load`, error);
      pane.replaceChildren(emptyState({ icon: 'puzzle', title: c('tabNotBuiltTitle'), message: c('tabNotBuiltMessage') }));
      handle = { show() {}, hide() {}, refresh: async () => {}, ready: Promise.resolve(), debugState: () => ({ tab: tabDef.id, loaded: false, errors: ['not_built'] }), unmount() {} };
    }
    handles[tabDef.id] = handle || {};
    return handles[tabDef.id];
  }
  return {
    async show(tabId, params = {}) {
      const def = tabs.find((item) => item.id === tabId) || tabs[0];
      if (!def) return null;
      const seq = ++showSeq;
      const previous = current;
      if (previous && previous !== def.id) {
        try { handles[previous]?.hide?.(); } catch (error) { console.warn('Capiz: tab hide failed', error); }
        if (panes.get(previous)) panes.get(previous).hidden = true;
      }
      current = def.id;
      frame.setTab?.(def.id);
      const handle = await ensure(def);
      if (current !== def.id || seq !== showSeq) return handle;
      const pane = panes.get(def.id);
      if (pane) {
        pane.hidden = false;
        pane.classList.remove('is-entering');
        void pane.offsetWidth;
        pane.classList.add('is-entering');
      }
      try { await handle?.show?.({ params, reason: previous ? 'tab' : 'open' }); } catch (error) { console.warn('Capiz: tab show failed', error); }
      return handle;
    },
    current() { return current; },
    handles,
    hide() {
      showSeq += 1;
      if (current) { try { handles[current]?.hide?.(); } catch { /* ignore */ } }
    },
    unmount() { for (const handle of Object.values(handles)) { try { handle?.unmount?.(); } catch { /* ignore */ } } },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Focus across re-renders (rev a11y-perf-1)

const FOCUS_KEY_ATTRS = ['data-focus-key', 'data-key', 'data-id', 'data-name', 'data-session-id', 'data-path', 'data-tab', 'data-page'];

function focusKeyAttr(node) {
  for (const attr of FOCUS_KEY_ATTRS) {
    const value = node.getAttribute?.(attr);
    if (value) return `${attr}=${value}`;
  }
  return '';
}

/** How a control is told apart from its siblings: a key attribute, its id, else tag + role + accessible name + text. */
function focusDescriptor(node) {
  if (!(node instanceof Element)) return '';
  const keyed = focusKeyAttr(node);
  if (keyed) return keyed;
  if (node.id) return `#${node.id}`;
  const label = node.getAttribute('aria-label') || node.getAttribute('title') || node.getAttribute('placeholder') || '';
  const text = String(node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${node.tagName}|${node.getAttribute('role') || ''}|${node.getAttribute('name') || ''}|${label}|${text}`;
}

/** The focused control's descriptor plus those of its keyed ancestors inside root (its row, group, card). */
function focusPath(node, root) {
  const ancestors = [];
  for (let up = node.parentElement; up && up !== root; up = up.parentElement) {
    const keyed = focusKeyAttr(up);
    if (keyed) ancestors.push(keyed);
  }
  return { own: focusDescriptor(node), ancestors, tag: node.tagName };
}

function findFocusTarget(root, path) {
  const focusable = (node) => Boolean(node) && typeof node.focus === 'function' && !node.hidden && !node.disabled && node.isConnected
    && (node.tabIndex >= 0 || node.matches('button, a[href], input, select, textarea, [tabindex]'));
  const ancestorsOf = (node) => {
    const list = [];
    for (let up = node.parentElement; up && up !== root; up = up.parentElement) {
      const keyed = focusKeyAttr(up);
      if (keyed) list.push(keyed);
    }
    return list;
  };
  const candidates = [...root.querySelectorAll(path.tag.toLowerCase())].filter((node) => focusDescriptor(node) === path.own && focusable(node));
  const exact = candidates.find((node) => ancestorsOf(node).join('\n') === path.ancestors.join('\n'));
  if (exact) return exact;
  if (path.ancestors.length) {
    const near = candidates.find((node) => ancestorsOf(node)[0] === path.ancestors[0]);
    if (near) return near;
  } else if (candidates.length === 1) {
    return candidates[0];
  }
  // The control itself is gone: its row (or card) when that row takes focus.
  for (const key of path.ancestors) {
    const [attr, ...rest] = key.split('=');
    const value = rest.join('=');
    const row = [...root.querySelectorAll(`[${attr}]`)].find((node) => node.getAttribute(attr) === value);
    if (row) {
      const target = focusable(row) ? row : row.querySelector('.hs-k-row-main, .hs-k-card-main, button, a[href], [tabindex="0"]');
      if (focusable(target)) return target;
    }
  }
  return null;
}

/**
 * Re-render part of a page without dropping keyboard focus to <body>: remembers which control inside `root` has
 * focus, runs `render()` (synchronous), then focuses the matching control in the new DOM — matched by a key
 * attribute (data-key, data-id, data-name …) on it or its row, else by tag, role, accessible name and text. A
 * background poll that rebuilds rows, kv values or an empty state keeps the person where they were (System ›
 * Overview, Agents, Inbox). Returns what render returned.
 */
export function keepFocus(root, render) {
  const active = doc()?.activeElement;
  const isElement = typeof Element === 'function' && active instanceof Element;
  const path = root && isElement && active !== root && root.contains(active) ? focusPath(active, root) : null;
  const result = render();
  if (path && !active.isConnected) {
    try {
      const target = findFocusTarget(root, path);
      target?.focus?.({ preventScroll: true });
    } catch { /* focus is best effort */ }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// Lists, rows, cards

/** An inset group (DESIGN §4.6). rows: row handles or nodes. collapsedKey persists the collapsed state. */
export function insetGroup({ title = '', count = null, collapsible = false, collapsedKey = '', footer = '', rows = [] } = {}) {
  const chevron = collapsible ? icon('chevron-down', { size: 10 }) : null;
  const titleText = h('span', { class: 'hs-k-group-title-text', text: title });
  const countEl = h('span', { class: 'hs-k-group-count', text: count === null || count === undefined ? '' : fmt.num(count) });
  const caption = collapsible
    ? h('button', { class: 'hs-k-group-caption is-toggle', aria: { expanded: 'true' } }, chevron, titleText, countEl)
    : h('div', { class: 'hs-k-group-caption' }, titleText, countEl);
  const list = h('div', { class: 'hs-k-group-list', role: 'list' });
  const footerEl = h('p', { class: 'hs-k-group-footer', text: footer });
  const node = h('section', { class: 'hs-k-group' }, caption, list, footerEl);
  const sync = () => {
    caption.hidden = !title && (count === null || count === undefined);
    countEl.hidden = count === null || count === undefined;
    footerEl.hidden = !footer;
  };
  let collapsed = false;
  const setCollapsed = (on, save = true) => {
    collapsed = Boolean(on);
    node.classList.toggle('is-collapsed', collapsed);
    list.hidden = collapsed;
    caption.setAttribute?.('aria-expanded', String(!collapsed));
    if (save && collapsedKey) studioStore.set(`group.${collapsedKey}`, collapsed).catch(() => {});
  };
  if (collapsible) {
    caption.addEventListener('click', () => setCollapsed(!collapsed));
    if (collapsedKey) studioStore.get(`group.${collapsedKey}`, false).then((value) => { if (value) setCollapsed(true, false); }).catch(() => {});
  }
  const setRows = (next) => {
    list.replaceChildren(...[].concat(next || []).map(elOf).filter(Boolean));
    list.hidden = collapsed || !list.childNodes.length;
  };
  list.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const mains = [...list.querySelectorAll('.hs-k-row-main:not(:disabled)')];
    const index = mains.indexOf(doc().activeElement);
    if (index < 0) return;
    const next = mains[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) { event.preventDefault(); next.focus(); }
  });
  setRows(rows);
  sync();
  return {
    el: node,
    list,
    setRows,
    setTitle(text, n = count) { title = text; count = n; titleText.textContent = String(text ?? ''); countEl.textContent = n === null || n === undefined ? '' : fmt.num(n); sync(); },
    setCount(n) { count = n; countEl.textContent = n === null || n === undefined ? '' : fmt.num(n); sync(); },
    setFooter(text) { footer = text; footerEl.textContent = String(text ?? ''); sync(); },
    setCollapsed,
  };
}

function leadingNode(leading) {
  if (!leading) return null;
  if (typeof leading === 'string') {
    return hasIcon(leading) ? h('span', { class: 'hs-k-row-glyph' }, icon(leading, { size: 15 })) : monogram(leading, { size: 24 });
  }
  return elOf(leading);
}

/** A list row: 44 px single line or 56 px two lines; accessory = switch, chevron, badge, small button or spinner. */
export function row({ id, leading = null, title = '', subtitle = '', meta = '', accessory = null, onOpen = null, selected = false, menu = null, disabled = false, ariaLabel = '', kv = false, wrap = false } = {}) {
  const lead = h('span', { class: 'hs-k-row-lead' });
  const titleEl = h('span', { class: 'hs-k-row-title' });
  const subtitleEl = h('span', { class: 'hs-k-row-subtitle' });
  const metaEl = h('span', { class: 'hs-k-row-meta' });
  const text = h('span', { class: 'hs-k-row-text' }, titleEl, subtitleEl);
  const main = onOpen
    ? h('button', { class: 'hs-k-row-main', on: { click: (event) => { if (!state.disabled) onOpen(event, handle); } } }, lead, text, metaEl)
    : h('div', { class: 'hs-k-row-main' }, lead, text, metaEl);
  const accessorySlot = h('span', { class: 'hs-k-row-accessory' });
  // kv: a key-value row (label + value) for detail panels; the value takes the free width (f0fix UX-12).
  // wrap: the subtitle wraps instead of ending in an ellipsis, for rows whose subtitle says what an action does or
  // where it sends data (DESIGN §1.3, §6.15: shown before acting, never cut off; integ-matrix-a/b at 900 px).
  const node = h('div', { class: ['hs-k-row', kv ? 'is-kv' : null, wrap ? 'is-wrap' : null], role: 'listitem', dataset: { id: id ?? null } }, main, accessorySlot);
  const state = { leading, title, subtitle, meta, accessory, selected: Boolean(selected), disabled: Boolean(disabled), ariaLabel };
  const render = () => {
    lead.replaceChildren(...[leadingNode(state.leading)].filter(Boolean));
    lead.hidden = !lead.childNodes.length;
    titleEl.replaceChildren(...[elOf(state.title) || ''].filter(Boolean));
    subtitleEl.replaceChildren(...[elOf(state.subtitle) || ''].filter(Boolean));
    subtitleEl.hidden = !state.subtitle;
    metaEl.replaceChildren(...[elOf(state.meta) || ''].filter(Boolean));
    metaEl.hidden = !state.meta;
    const acc = state.accessory === 'chevron' ? icon('chevron-right', { size: 12 }) : elOf(state.accessory);
    accessorySlot.replaceChildren(...[acc].filter(Boolean));
    accessorySlot.hidden = !acc;
    node.classList.toggle('is-two-line', Boolean(state.subtitle));
    node.classList.toggle('is-selected', state.selected);
    node.classList.toggle('is-disabled', state.disabled);
    node.classList.toggle('is-openable', Boolean(onOpen));
    if (onOpen) {
      main.disabled = state.disabled;
      main.setAttribute('aria-current', state.selected ? 'true' : 'false');
      if (state.ariaLabel) main.setAttribute('aria-label', state.ariaLabel); else main.removeAttribute('aria-label');
    }
  };
  if (menu) contextMenu(node, typeof menu === 'function' ? menu : () => menu);
  const handle = {
    el: node,
    main,
    update(partial = {}) { Object.assign(state, partial); render(); },
    setSelected(on) { state.selected = Boolean(on); render(); },
    focus() { main.focus?.(); },
  };
  render();
  return handle;
}

/** A card (DESIGN §4.7): media, title, byline, badges, body (2-line clamp), footer meta + one accessory; whole card is one button. */
export function card({ id, media = null, title = '', byline = '', badges = [], body = '', footer = '', accessory = null, onOpen = null, selected = false } = {}) {
  const node = h('article', { class: 'hs-k-card', dataset: { id: id ?? null } });
  const state = { media, title, byline, badges, body, footer, accessory, selected: Boolean(selected) };
  if (onOpen) {
    node.tabIndex = 0;
    node.setAttribute('role', 'button');
    node.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('button, a, [role="switch"]') && event.target.closest('.hs-k-card') === node && event.target !== node) return;
      onOpen(event, handle);
    });
    node.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && event.target === node) { event.preventDefault(); onOpen(event, handle); }
    });
  }
  const render = () => {
    const mediaEl = elOf(state.media);
    const badgeNodes = (state.badges || []).map(elOf).filter(Boolean);
    const badgesEl = badgeNodes.length ? h('div', { class: 'hs-k-card-badges' }, ...badgeNodes) : null;
    const footerAcc = elOf(state.accessory);
    // A card without badges, body or footer leaves those parts out (null children are dropped: replaceChildren would
    // turn each null into a visible "null" text node; w1check hook 1).
    node.replaceChildren(...[
      h('div', { class: 'hs-k-card-head' }, mediaEl ? h('div', { class: 'hs-k-card-media' }, mediaEl) : null,
        h('div', { class: 'hs-k-card-titles' }, h('h3', { class: 'hs-k-card-title', text: typeof state.title === 'string' ? state.title : '' }, typeof state.title === 'string' ? null : elOf(state.title)),
          state.byline ? h('p', { class: 'hs-k-card-byline' }, elOf(state.byline)) : null)),
      badgesEl,
      state.body ? h('p', { class: 'hs-k-card-body' }, elOf(state.body)) : null,
      (state.footer || footerAcc) ? h('div', { class: 'hs-k-card-foot' }, h('span', { class: 'hs-k-card-meta' }, elOf(state.footer) || ''), footerAcc) : null,
    ].filter(Boolean));
    node.classList.toggle('is-selected', state.selected);
    if (onOpen) node.setAttribute('aria-pressed', String(state.selected));
    if (typeof state.title === 'string' && onOpen) node.setAttribute('aria-label', state.title);
  };
  const handle = {
    el: node,
    update(partial = {}) { Object.assign(state, partial); render(); },
    setSelected(on) { state.selected = Boolean(on); render(); },
  };
  render();
  return handle;
}

/** A card grid that renders `pageSize` items, then more as the end scrolls into view (DESIGN §3.4 L2). */
export function cardGrid({ minWidth = 232, items = [], renderItem, pageSize = 60 } = {}) {
  const grid = h('div', { class: 'hs-k-grid', style: { '--hs-k-grid-min': `${minWidth}px` } });
  const note = h('p', { class: 'hs-k-grid-note' });
  const sentinel = h('div', { class: 'hs-k-grid-sentinel', attrs: { 'aria-hidden': 'true' } });
  const node = h('div', { class: 'hs-k-grid-wrap' }, grid, note, sentinel);
  let list = [];
  let shown = 0;
  const renderMore = () => {
    const next = list.slice(shown, shown + pageSize);
    for (const item of next) {
      const rendered = typeof renderItem === 'function' ? renderItem(item) : null;
      const el = elOf(rendered);
      if (el) grid.append(el);
    }
    shown += next.length;
    note.hidden = shown >= list.length || list.length <= pageSize;
    note.textContent = c('showing', { shown: fmt.num(shown), total: fmt.num(list.length) });
  };
  let observer = null;
  if (typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && shown < list.length) renderMore();
    }, { rootMargin: '400px' });
    observer.observe(sentinel);
  }
  const setItems = (next) => {
    list = Array.isArray(next) ? next : [];
    grid.replaceChildren();
    shown = 0;
    renderMore();
  };
  setItems(items);
  return { el: node, grid, setItems, get shown() { return shown; }, dispose() { observer?.disconnect(); } };
}

// ---------------------------------------------------------------------------------------------------------------
// Tooltips for cut-off text (integ-matrix-a/b)

/**
 * One delegated hover handler for every Stage 2 surface: text that is cut off by an ellipsis or a line clamp (row
 * titles, card bylines, tile names, roster lines, header subtitles…) gets its full text as a tooltip while it is cut
 * off. Elements with their own title are left alone. Installed once by the shell.
 */
export function installTruncationTips(root = doc()) {
  if (!root || root.__hsTruncTips) return;
  root.__hsTruncTips = true;
  const cutOff = (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  root.addEventListener('mouseover', (event) => {
    let el = event.target instanceof Element ? event.target : null;
    for (let depth = 0; el && depth < 4; depth += 1, el = el.parentElement) {
      if (!el.closest('.hs-ui')) return;
      const style = globalThis.getComputedStyle?.(el);
      if (!style) return;
      const clamps = style.textOverflow === 'ellipsis' || (style.webkitLineClamp && style.webkitLineClamp !== 'none');
      if (!clamps) continue;
      const ours = el.dataset.hsTip === '1';
      if (el.hasAttribute('title') && !ours) return;
      if (cutOff(el)) {
        const text = String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (text) { el.setAttribute('title', text); el.dataset.hsTip = '1'; }
      } else if (ours) {
        el.removeAttribute('title');
        delete el.dataset.hsTip;
      }
      return;
    }
  }, { passive: true });
}

// ---------------------------------------------------------------------------------------------------------------
// Window visibility for page polls (integ-runtime F2)

/** False while the window is hidden (minimised, fully covered, on another Space): page polls pause then. */
export function windowVisible() {
  return doc()?.visibilityState !== 'hidden';
}

const windowVisibleListeners = new Set();
let windowVisibleWired = false;
/**
 * Calls fn() each time the window becomes visible again, so a page whose poll paused while hidden refreshes once and
 * resumes its schedule. Returns an unsubscribe function.
 */
export function onWindowVisible(fn) {
  if (typeof fn !== 'function') return () => {};
  windowVisibleListeners.add(fn);
  if (!windowVisibleWired && doc()) {
    windowVisibleWired = true;
    doc().addEventListener('visibilitychange', () => {
      if (!windowVisible()) return;
      for (const listener of [...windowVisibleListeners]) {
        try { listener(); } catch (error) { console.warn('Capiz: window-visible handler failed', error); }
      }
    });
  }
  return () => windowVisibleListeners.delete(fn);
}

// ---------------------------------------------------------------------------------------------------------------
// Inspector (DESIGN §3.5)

// Open inspectors, newest last: Esc with nothing focused (focus left on <body>) closes the newest visible one.
const openInspectors = [];
let inspectorDocKeys = false;
function visibleRoot(el) { return Boolean(el?.isConnected && el.getClientRects().length); }
function installInspectorDocKeys() {
  if (inspectorDocKeys || !doc()) return;
  inspectorDocKeys = true;
  doc().addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || sheetStack.length) return;
    const active = doc().activeElement;
    if (active && active !== doc().body && active !== doc().documentElement) return;
    for (let i = openInspectors.length - 1; i >= 0; i -= 1) {
      const entry = openInspectors[i];
      if (visibleRoot(entry.frame.root)) { event.preventDefault(); entry.close(); return; }
    }
  });
}
// The selectable items of a list or grid the inspector belongs to (kit rows and cards).
const SELECTABLE = '.hs-k-row.is-openable > .hs-k-row-main:not(:disabled), .hs-k-card[role="button"]';

/** The detail panel of a frame: docked when the content area is ≥ 880 px, an overlay with Back below. */
export function inspector(frame, { onClose } = {}) {
  const slot = frame.inspectorSlot;
  const titleEl = h('h2', { class: 'hs-k-insp-title' });
  const actionsEl = h('div', { class: 'hs-k-insp-actions' });
  const closeButton = h('button', { class: 'hs-k-insp-close', aria: { label: c('closeInspector') } }, icon('close', { size: 11 }));
  const backButton = h('button', { class: 'hs-k-insp-back' }, icon('chevron-left', { size: 12 }), h('span', { text: c('inspectorBack') }));
  const head = h('div', { class: 'hs-k-insp-head' }, backButton, titleEl, actionsEl, closeButton);
  const content = h('div', { class: 'hs-k-insp-body' });
  let open = false;
  let returnFocus = null;
  const entry = { frame, close: () => close() };
  const close = () => {
    if (!open) return;
    open = false;
    const at = openInspectors.indexOf(entry);
    if (at >= 0) openInspectors.splice(at, 1);
    slot.hidden = true;
    frame.root.classList.remove('has-inspector');
    content.replaceChildren();
    const target = returnFocus;
    returnFocus = null;
    if (target?.isConnected) target.focus?.({ preventScroll: true });
    if (typeof onClose === 'function') onClose();
  };
  closeButton.addEventListener('click', close);
  backButton.addEventListener('click', close);
  slot.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); close(); }
  });
  // DESIGN §3.5: Esc closes and ↑/↓ moves the selection while it stays open, also from the list, where focus stays after
  // a row or card opened it (integ-matrix-a/b: Esc and arrows only worked with focus inside the docked panel).
  frame.root.addEventListener('keydown', (event) => {
    if (!open || event.defaultPrevented || !(event.target instanceof Element) || slot.contains(event.target)) return;
    if (event.target.closest('input, textarea, select, [contenteditable="true"], [role="menu"]')) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const current = event.target.closest(SELECTABLE);
    if (!current || !frame.body?.contains(current)) return;
    const items = [...frame.body.querySelectorAll(SELECTABLE)].filter((el) => el.getClientRects().length);
    const next = items[items.indexOf(current) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus({ preventScroll: false });
    next.scrollIntoView?.({ block: 'nearest' });
    next.click();
  });
  installInspectorDocKeys();
  return {
    open(node, { title = '', actions = [] } = {}) {
      if (!open) returnFocus = doc().activeElement instanceof HTMLElement ? doc().activeElement : null;
      if (!openInspectors.includes(entry)) openInspectors.push(entry);
      slot.replaceChildren(head, content);
      titleEl.textContent = String(title || '');
      actionsEl.replaceChildren(...[].concat(actions || []).map(elOf).filter(Boolean));
      content.replaceChildren(...[elOf(node)].filter(Boolean));
      content.scrollTop = 0;
      slot.hidden = false;
      open = true;
      frame.root.classList.add('has-inspector');
      if (frame.root.classList.contains('is-narrow')) setTimeout(() => backButton.focus({ preventScroll: true }), 30);
    },
    close,
    isOpen: () => open,
    setTitle(text) { titleEl.textContent = String(text || ''); },
    body: content,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Sheets, confirms, consent (DESIGN §4.10-4.12)

const sheetStack = [];

function sheetLayer() {
  let layer = doc().getElementById('hsSheetLayer');
  if (!layer) {
    layer = h('div', { id: 'hsSheetLayer', class: 'hs-k-sheet-layer hs-ui' });
    doc().body.append(layer);
  }
  return layer;
}

function focusables(root) {
  return [...root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((node) => !node.disabled && !node.hidden && node.offsetParent !== null);
}

// Layering (s3-kit-fix M2): popovers and palettes are the kit's overlays. A sheet closes every open overlay when it
// opens, so an overlay that is open while a sheet is open was opened above it: the sheet then leaves focus and keys to
// that overlay (one Esc closes one layer; typing and Return stay in the overlay).
const KIT_OVERLAY = '.hs-k-pop, .hs-k-pal-layer';
function inKitOverlay(node) {
  return node instanceof Element && Boolean(node.closest(KIT_OVERLAY));
}
function kitOverlayOpen() {
  return popoverStack.length > 0 || openPalettes.size > 0;
}
function closeKitOverlays() {
  for (const pop of [...popoverStack].reverse()) pop.close('sheet');
  for (const pal of [...openPalettes]) pal.close('sheet');
}
/**
 * Like lib/dialog-focus holdFocusInside, but focus moving into a kit overlay above is left there (no focus fight).
 * s3-fix (s3-rev-a11y-2): `isTop` (sheets) — a sheet with another sheet stacked above it (a kit.confirm over the agent
 * card or an editor) holds nothing; only the top sheet holds focus, so the two holds never pull focus back and forth.
 */
function holdKitFocus(box, fallback, isTop = null) {
  const pullBack = (event) => {
    if (box.hidden || box.contains(event.target) || inKitOverlay(event.target)) return;
    if (typeof isTop === 'function' && !isTop()) return;
    (fallback() || box).focus();
  };
  return {
    start: () => doc().addEventListener('focusin', pullBack),
    stop: () => doc().removeEventListener('focusin', pullBack),
  };
}

function setBackgroundInert(on) {
  for (const node of [doc().getElementById('hsSidebar'), doc().querySelector('main.shell')]) {
    if (!node) continue;
    if (on) {
      if (!node.hasAttribute('data-hs-sheet-inert')) node.setAttribute('data-hs-sheet-inert', node.inert ? '1' : '0');
      node.inert = true;
    } else if (node.hasAttribute('data-hs-sheet-inert')) {
      node.inert = node.getAttribute('data-hs-sheet-inert') === '1';
      node.removeAttribute('data-hs-sheet-inert');
    }
  }
}

/**
 * A modal sheet. actions: [{ id, label, kind: primary|secondary|destructive|cancel, disabled, isDefault }] in any order;
 * the footer is laid out Mac style: [destructive] … [cancel/secondary] [primary]. onAction(id, handle): return false
 * (or a promise resolving false) to keep the sheet open; a returned promise shows the button busy until it settles.
 * While that promise is pending every other action, Cancel included, is held (Mac sheet behaviour: a write that is on
 * its way cannot be "cancelled" by closing the sheet), and Escape and a click outside are refused; the sheet re-enables
 * when the promise settles (success, error or the call's own timeout). `holdLimitMs` (default 4 min) is the backstop:
 * a promise still pending after it releases Cancel again, so a sheet can never stay locked.
 * Stage 3: `isDirty` (() → boolean), `dirtyLabel` and `dirtyWhere` list an editor sheet in the unsaved-changes registry
 * (studio/dirty.mjs) while it is open (DESIGN-3 §10.1).
 */
export const SHEET_HOLD_LIMIT_MS = 4 * 60_000;
export function sheet({ title = '', subtitle = '', body = null, size = 'medium', actions = [], dismissible = true, onAction = null, role = 'dialog', onDismiss = null, holdLimitMs = SHEET_HOLD_LIMIT_MS, isDirty = null, dirtyLabel = '', dirtyWhere = '' } = {}) {
  const titleId = `hsSheetTitle${Math.random().toString(36).slice(2, 8)}`;
  const titleEl = h('h2', { class: 'hs-k-sheet-title', id: titleId, text: title });
  const subtitleEl = subtitle ? h('p', { class: 'hs-k-sheet-subtitle', text: subtitle }) : null;
  const bodyEl = h('div', { class: 'hs-k-sheet-body' });
  const footLeft = h('div', { class: 'hs-k-sheet-foot-left' });
  const footRight = h('div', { class: 'hs-k-sheet-foot-right' });
  const foot = h('div', { class: 'hs-k-sheet-foot' }, footLeft, footRight);
  const panel = h('div', { class: ['hs-k-sheet', `is-${size}`], role, aria: { modal: 'true', labelledby: titleId } },
    h('div', { class: 'hs-k-sheet-head' }, titleEl, subtitleEl), bodyEl, foot);
  const scrim = h('div', { class: 'hs-k-sheet-scrim' });
  const wrap = h('div', { class: 'hs-k-sheet-wrap' }, scrim, panel);
  const buttons = new Map();
  let busy = new Set();
  let holdTimer = 0;
  let holdReleased = false; // the backstop fired: Cancel usable again while a call is still pending
  let resolveResult;
  const result = new Promise((resolve) => { resolveResult = resolve; });
  let closed = false;
  closeKitOverlays(); // M2: nothing stays above the scrim or fights the sheet for focus (before previousFocus is read)
  const focusHold = holdKitFocus(panel, () => focusables(panel)[0] || panel, () => sheetStack[sheetStack.length - 1] === handle);
  const previousFocus = doc().activeElement;

  const defaultAction = () => actions.find((a) => a.isDefault) || actions.find((a) => a.kind === 'primary');
  const cancelAction = () => actions.find((a) => a.kind === 'cancel');
  for (const action of actions) {
    const kind = action.kind === 'cancel' ? 'secondary' : (action.kind || 'secondary');
    const isDefault = action.isDefault || (action.kind === 'primary' && !actions.some((a) => a.isDefault));
    const btn = button({ label: action.label, kind: kind === 'destructive' && action.filled ? 'destructive-filled' : kind, size: 'large', disabled: action.disabled, disabledReason: action.disabledReason || '', className: isDefault ? 'is-default' : '', onClick: () => run(action.id) });
    buttons.set(action.id, btn);
    if (action.kind === 'destructive' && actions.some((a) => a.kind === 'primary' || a.kind === 'secondary')) footLeft.append(btn.el);
    else footRight.append(btn.el);
  }
  // Mac order on the right: cancel/secondary first, primary/destructive-confirm last.
  const ordered = [...footRight.children].sort((a, b) => Number(a.classList.contains('is-primary') || a.classList.contains('is-destructive-filled')) - Number(b.classList.contains('is-primary') || b.classList.contains('is-destructive-filled')));
  footRight.replaceChildren(...ordered);
  foot.hidden = !actions.length;

  async function run(id) {
    if (closed || busy.has(id)) return;
    const action = actions.find((a) => a.id === id);
    if (!action || buttons.get(id)?.disabled) return;
    // rev-web-3 / fix2 (recheck-7): while one action's promise is pending no other action runs: a second write (Save
    // paused while Save routine is in flight, Give up while Try again runs) or a Cancel that would close the sheet as
    // if nothing happened while the write still lands. Only the hold-limit backstop lets Cancel through.
    if (busy.size && !(action.kind === 'cancel' && holdReleased)) return;
    let outcome;
    try {
      outcome = typeof onAction === 'function' ? onAction(id, handle) : undefined;
      if (outcome && typeof outcome.then === 'function') {
        handle.setBusy(id, true);
        outcome = await outcome;
      }
    } catch (error) {
      handle.setBusy(id, false);
      if (!isAbort(error)) toast({ kind: 'error', title: errorTitle(error), detail: error?.message || '' });
      return;
    }
    if (closed) return;
    handle.setBusy(id, false);
    if (outcome === false) return;
    close(id === cancelAction()?.id ? null : id);
  }

  function close(value = null) {
    if (closed) return;
    closed = true;
    clearTimeout(holdTimer);
    unregisterDirty();
    focusHold.stop();
    doc().removeEventListener('keydown', onKey, true);
    wrap.classList.add('is-closing');
    const index = sheetStack.indexOf(handle);
    if (index >= 0) sheetStack.splice(index, 1);
    const finish = () => {
      wrap.remove();
      if (!sheetStack.length) setBackgroundInert(false);
      if (previousFocus?.isConnected) previousFocus.focus?.({ preventScroll: true });
    };
    const reduce = doc().documentElement.classList.contains('hs-reduced-motion');
    setTimeout(finish, reduce ? 100 : 140);
    resolveResult(value);
  }

  function onKey(event) {
    if (sheetStack[sheetStack.length - 1] !== handle) return;
    if (kitOverlayOpen() || inKitOverlay(event.target)) return; // M2: the popover or palette above handles its keys
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!dismissible || (busy.size && !holdReleased)) return;
      close(null);
      return;
    }
    if (event.key === 'Tab') {
      const items = focusables(panel);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && doc().activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && doc().activeElement === last) { event.preventDefault(); first.focus(); }
      return;
    }
    if (event.key === 'Enter' && !event.isComposing) {
      const target = event.target;
      if (target instanceof HTMLTextAreaElement || target instanceof HTMLButtonElement || (target instanceof Element && target.closest('[role="switch"], .hs-k-chips'))) return;
      const def = defaultAction();
      if (def && !buttons.get(def.id)?.disabled) { event.preventDefault(); void run(def.id); }
    }
  }

  const handle = {
    el: panel,
    body: bodyEl,
    result,
    close,
    // The shell leaving the page (f0fix UX-1): like Cancel, after the sheet's own onDismiss (an Activity sheet hides).
    dismiss() {
      if (closed) return;
      try { onDismiss?.(); } catch (error) { console.warn('Capiz kit: onDismiss failed', error); }
      close(null);
    },
    setBusy(id, on) {
      if (on) busy.add(id); else busy.delete(id);
      buttons.get(id)?.setBusy(on);
      clearTimeout(holdTimer);
      holdTimer = 0;
      holdReleased = false;
      if (busy.size && Number(holdLimitMs) > 0) {
        holdTimer = setTimeout(() => { if (!closed && busy.size) { holdReleased = true; syncHeld(); } }, Number(holdLimitMs));
      }
      syncHeld();
    },
    /** Whether an action's call is pending (the other actions, Cancel included, are held meanwhile). */
    isBusy: () => busy.size > 0,
    setActionDisabled(id, on, reason = '') { buttons.get(id)?.setDisabled(on, reason); },
    setActionLabel(id, label) { buttons.get(id)?.setLabel(label); },
    setBody(node) { bodyEl.replaceChildren(...[].concat(node || []).map(elOf).filter(Boolean)); },
    setTitle(text) { titleEl.textContent = String(text || ''); },
    button: (id) => buttons.get(id),
    /** The editor's unsaved state may have changed (the registry re-counts; typing inside the sheet does this too). */
    touchDirty: () => dirtyRegistry.touch(),
  };
  // Stage 3 (DESIGN-3 §10.1): an editor sheet given isDirty is listed in the unsaved-changes registry while it is open,
  // so ⌘Q and closing the window ask first. Its focus callback brings the sheet forward (Review… in the native alert).
  let unregisterDirty = () => {};
  if (typeof isDirty === 'function') {
    try {
      unregisterDirty = dirtyRegistry.register({
        id: `sheet.${titleId}`,
        label: dirtyLabel || title,
        where: dirtyWhere,
        isDirty,
        focus: () => {
          if (closed) return;
          const field = panel.querySelector('input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), select:not(:disabled)');
          (field || focusables(panel)[0] || panel).focus?.({ preventScroll: false });
        },
      });
    } catch (error) {
      console.warn('Capiz kit: the sheet could not join the unsaved-changes list', error?.message);
    }
    let touchTimer = 0;
    panel.addEventListener('input', () => { clearTimeout(touchTimer); touchTimer = setTimeout(() => { if (!closed) dirtyRegistry.touch(); }, 250); });
  }
  // The other actions are held while a call is pending (refused by run(), aria-disabled for assistive tech, the
  // disabled look); Cancel too, until the hold-limit backstop releases it.
  function syncHeld() {
    for (const [otherId, btn] of buttons) {
      if (busy.has(otherId)) continue;
      const isCancel = actions.find((a) => a.id === otherId)?.kind === 'cancel';
      const held = busy.size > 0 && !(isCancel && holdReleased);
      btn.el.classList.toggle('is-held', held);
      if (held) btn.el.setAttribute('aria-disabled', 'true');
      else if (!btn.disabled) btn.el.removeAttribute('aria-disabled');
    }
  }
  handle.setBody(body);
  if (dismissible) scrim.addEventListener('click', () => { if (!busy.size || holdReleased) close(null); });
  sheetLayer().append(wrap);
  sheetStack.push(handle);
  setBackgroundInert(true);
  doc().addEventListener('keydown', onKey, true);
  focusHold.start();
  // Toasts move clear of the sheet's title (and follow it when its body grows or shrinks).
  placeToasts();
  const sheetResize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (!closed) placeToasts(); }) : null;
  sheetResize?.observe(panel);
  handle.result.then(() => { sheetResize?.disconnect(); setTimeout(() => placeToasts(), 0); });
  setTimeout(() => {
    if (closed) return;
    const field = panel.querySelector('input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), select:not(:disabled)');
    const fallback = panel.querySelector('.hs-k-sheet-foot .is-default:not(:disabled)') || focusables(panel)[0] || panel;
    (field || fallback).focus?.({ preventScroll: true });
  }, 20);
  return handle;
}

/** How many kit sheets are open (the shell checks this before it changes page). */
export function openSheetCount() {
  return sheetStack.length;
}

/**
 * Close every open sheet as Cancel (result null; a confirm resolves false). The shell calls this before it leaves a
 * page, so a page's confirm never stays on screen over another page (f0fix UX-1). A sheet mid-call closes too: its
 * call keeps running and settles into the page it came from.
 */
export function dismissSheets() {
  const open = [...sheetStack].reverse();
  for (const handle of open) {
    try { handle.dismiss(); } catch { /* already closing */ }
  }
  return open.length;
}

/**
 * A confirm dialog for destructive or consequential actions. Resolves true when confirmed (DESIGN §4.11).
 * scope: the line saying what it touches; a string, or { text, icon }. scopeIcon picks its glyph (default 'globe' for
 * "Contacts …" lines; e.g. 'agents' for "every agent", 'person' for one agent, 'cpu' for this Mac; P-memory hook 2).
 */
export function confirm({ title = '', message = '', bullets = [], scope = '', scopeIcon = '', confirmLabel = 'OK', tone = 'destructive', requireText = '', cancelLabel = c('cancel') } = {}) {
  const parts = [];
  const scopeText = scope && typeof scope === 'object' ? String(scope.text || '') : String(scope || '');
  const scopeGlyph = (scope && typeof scope === 'object' && scope.icon) || scopeIcon || 'globe';
  if (message) parts.push(h('p', { class: 'hs-k-confirm-message', text: message }));
  if (bullets.length) parts.push(h('ul', { class: 'hs-k-confirm-bullets' }, ...bullets.map((text) => h('li', { text }))));
  if (scopeText) parts.push(h('p', { class: 'hs-k-confirm-scope' }, icon(hasIcon(scopeGlyph) ? scopeGlyph : 'globe', { size: 12 }), h('span', { text: scopeText })));
  let input = null;
  if (requireText) {
    input = h('input', { class: 'hs-k-input', type: 'text', attrs: { autocomplete: 'off', spellcheck: 'false', 'aria-label': c('typeToConfirm', { text: requireText }) } });
    parts.push(h('label', { class: 'hs-k-confirm-type' }, h('span', { text: c('typeToConfirm', { text: requireText }) }), input));
  }
  const handle = sheet({
    title,
    size: 'small',
    role: 'alertdialog',
    body: parts,
    actions: [
      { id: 'cancel', label: cancelLabel, kind: 'cancel', isDefault: !requireText },
      { id: 'confirm', label: confirmLabel, kind: tone === 'destructive' ? 'destructive' : 'primary', filled: true, disabled: Boolean(requireText), isDefault: Boolean(requireText) },
    ],
  });
  handle.el.classList.add('is-confirm');
  if (input) {
    input.addEventListener('input', () => handle.setActionDisabled('confirm', input.value.trim() !== requireText));
    setTimeout(() => input.focus(), 30);
  } else {
    setTimeout(() => handle.button('cancel')?.el.focus(), 30);
  }
  return handle.result.then((value) => value === 'confirm');
}

/** Capability consent before an install (DESIGN §4.12). Resolves 'allow' | 'without' | 'cancel'. */
export function consent({ title = '', intro = '', items = [], source = '', allowLabel = c('consentAllow'), withoutLabel = c('consentWithout') } = {}) {
  const list = h('ul', { class: 'hs-k-consent-list' }, ...items.map((item) => h('li', { class: 'hs-k-consent-item' },
    icon('shield', { size: 14 }), h('div', null, h('strong', { text: item.label }), item.description ? h('p', { text: item.description }) : null))));
  const body = [intro ? h('p', { class: 'hs-k-consent-intro', text: intro }) : null, list, source ? h('p', { class: 'hs-k-consent-source', text: source }) : null];
  const actions = [{ id: 'cancel', label: c('cancel'), kind: 'cancel' }];
  if (withoutLabel) actions.push({ id: 'without', label: withoutLabel, kind: 'secondary' });
  actions.push({ id: 'allow', label: allowLabel, kind: 'primary', isDefault: true });
  const handle = sheet({ title, size: 'medium', body, actions });
  return handle.result.then((value) => (value === 'allow' || value === 'without' ? value : 'cancel'));
}

/** A scan report (DESIGN §4.12): verdict capsule, policy sentence, findings table, collapsible raw report. */
export function scanReport({ verdict = '', policy = '', policyReason = '', findings = [], raw = '' } = {}) {
  const v = String(verdict || '').toLowerCase();
  const tone = v === 'safe' ? 'ok' : v === 'caution' ? 'warn' : v === 'dangerous' ? 'danger' : 'neutral';
  const label = v === 'safe' ? c('verdictSafe') : v === 'caution' ? c('verdictCaution') : v === 'dangerous' ? c('verdictDangerous') : c('verdictUnknown');
  const allows = policy === 'allow' || policy === true || policy === 'allowed';
  const policyText = policyReason || (policy ? (allows ? c('policyAllows') : c('policyBlocks')) : '');
  const rows = (Array.isArray(findings) ? findings : []).map((finding) => h('tr', null,
    h('td', null, badge({ text: String(finding.severity || ''), tone: /crit|high|danger/i.test(finding.severity) ? 'danger' : /med|warn|caution/i.test(finding.severity) ? 'warn' : 'neutral' })),
    h('td', { class: 'hs-k-mono-text-cell', text: [finding.file, finding.line].filter((x) => x !== undefined && x !== null && x !== '').join(':') }),
    h('td', { text: String(finding.description || finding.message || '') })));
  const table = rows.length
    ? h('table', { class: 'hs-k-findings' }, h('thead', null, h('tr', null, h('th', { text: c('findingsSeverity') }), h('th', { text: c('findingsWhere') }), h('th', { text: c('findingsWhat') }))), h('tbody', null, ...rows))
    : h('p', { class: 'hs-k-findings-none', text: c('noFindings') });
  const rawBlock = raw ? h('details', { class: 'hs-k-raw' }, h('summary', { text: c('showRaw') }), h('pre', { class: 'hs-k-pre', text: String(raw) })) : null;
  return h('div', { class: ['hs-k-scan', `is-${tone}`] },
    h('div', { class: 'hs-k-scan-head' }, capsule({ text: label, tone }), policyText ? h('p', { class: 'hs-k-scan-policy', text: policyText }) : null),
    table, rawBlock);
}

/**
 * The Activity sheet for long-running work (DESIGN §4.13): phase label, elapsed time, indeterminate or byte-progress
 * bar, optional live log, Hide (keeps running) and Stop where supported; done()/fail() show the result.
 * phases: [{ afterMs, text }] drive the phase label by elapsed time (never fake percentages).
 */
export function activity({ title = '', phases = [], log = false, determinate = false, stopLabel = '', onStop = null, onHide = null } = {}) {
  const phaseEl = h('p', { class: 'hs-k-act-phase', text: phases[0]?.text || c('loading') });
  const elapsedEl = h('span', { class: 'hs-k-act-elapsed', text: '0:00' });
  const bar = h('div', { class: ['hs-k-progress', determinate ? 'is-determinate' : 'is-indeterminate'], role: 'progressbar', aria: { label: title } }, h('span', { class: 'hs-k-progress-fill' }));
  const progressText = h('p', { class: 'hs-k-act-progress', hidden: !determinate });
  const logViewer = log ? monoViewer({ lines: [], wrap: true, maxLines: 200, compact: true }) : null;
  const resultEl = h('div', { class: 'hs-k-act-result', hidden: true });
  const live = h('div', { class: 'hs-k-act-live' }, h('div', { class: 'hs-k-act-row' }, spinner({ size: 14 }), phaseEl, elapsedEl), bar, progressText, logViewer?.el, h('p', { class: 'hs-k-act-hint', text: c('activityHideHint') }));
  const started = Date.now();
  let ended = false;
  let endedTitle = '';
  let tick = 0;
  let current = null; // the open sheet; null while hidden
  let lastResult = Promise.resolve(null);
  const logHasLines = () => Boolean(logViewer && logViewer.lines.length);
  const scrollLogToEnd = () => {
    const lines = logViewer?.el.querySelector('.hs-k-mono-lines');
    if (lines) lines.scrollTop = lines.scrollHeight;
  };
  const updateTick = () => {
    if (ended) return;
    const ms = Date.now() - started;
    elapsedEl.textContent = fmt.duration(ms / 1000, { style: 'clock' });
    if (phases.length && !phaseEl.dataset.manual) {
      const phase = [...phases].reverse().find((entry) => ms >= (entry.afterMs || 0));
      if (phase) phaseEl.textContent = phase.text;
    }
  };
  // The finished look of a sheet: Done replaces Stop/Hide, and the title names the outcome (w2check hook 2).
  const applyFinishedChrome = (handle) => {
    if (endedTitle) handle.setTitle(endedTitle);
    for (const id of ['stop', 'hide']) {
      const btn = handle.button(id);
      if (btn) btn.el.hidden = true;
    }
    const foot = handle.el.querySelector('.hs-k-sheet-foot-right');
    if (foot && !foot.querySelector('.hs-k-act-done')) {
      const done = button({ label: c('done'), kind: 'primary', size: 'large', className: 'is-default hs-k-act-done', onClick: () => handle.close('done') });
      foot.append(done.el);
      setTimeout(() => done.el.focus(), 30);
    }
  };
  const openSheet = () => {
    const actions = [];
    if (onStop) actions.push({ id: 'stop', label: stopLabel || c('stop'), kind: 'destructive' });
    actions.push({ id: 'hide', label: c('hide'), kind: 'secondary', isDefault: true });
    const handle = sheet({
      title: ended && endedTitle ? endedTitle : title,
      size: 'medium',
      dismissible: false,
      body: [live, resultEl],
      actions,
      // Leaving the page while the task runs is a Hide: the task keeps going and the page's Activity chip tracks it.
      onDismiss: () => { if (!ended) onHide?.(); },
      onAction: async (id) => {
        if (id === 'stop') { await onStop?.(); return false; }
        if (id === 'done') return true;
        if (id === 'hide') { onHide?.(); return true; }
        return true;
      },
    });
    current = handle;
    lastResult = handle.result;
    clearInterval(tick);
    if (!ended) { updateTick(); tick = setInterval(updateTick, 500); }
    handle.result.then(() => {
      if (current === handle) { current = null; clearInterval(tick); }
    });
    if (ended) applyFinishedChrome(handle);
    if (logHasLines()) setTimeout(scrollLogToEnd, 0);
    return handle;
  };
  openSheet();
  const finish = ({ ok, titleText, detail, actionsList, sheetTitle }) => {
    ended = true;
    clearInterval(tick);
    endedTitle = String(sheetTitle || '') || (ok ? c('activityDone') : c('activityFailed'));
    live.hidden = true;
    resultEl.hidden = false;
    // The log goes under a failure only when it has lines: an early failure (e.g. the request itself was refused)
    // shows no empty log box (P-system hook 3).
    const showLog = logViewer && !ok && logHasLines();
    resultEl.replaceChildren(
      h('div', { class: ['hs-k-act-outcome', ok ? 'is-ok' : 'is-fail'] }, icon(ok ? 'check' : 'warning', { size: 18 }),
        h('div', null, h('strong', { text: titleText || (ok ? c('activityDone') : c('activityFailed')) }), detail ? h('p', { text: detail }) : null)),
      ...(showLog ? [logViewer.el] : []),
      ...(actionsList && actionsList.length ? [h('div', { class: 'hs-k-act-extra' }, ...actionsList.map((a) => button({ label: a.label, kind: a.kind || 'secondary', onClick: () => a.onClick?.(current || { close() {} }) }).el))] : []),
    );
    if (showLog) setTimeout(scrollLogToEnd, 0);
    if (current) applyFinishedChrome(current);
  };
  return {
    get el() { return current?.el || null; },
    get result() { return lastResult; },
    /** Whether the sheet is on screen (false after Hide). */
    isOpen() { return Boolean(current); },
    /** Show the sheet again after Hide (the same live phase, progress and log; or the outcome once it ended). */
    show() { if (!current) openSheet(); return current?.el || null; },
    setPhase(text) { phaseEl.dataset.manual = '1'; phaseEl.textContent = String(text || ''); },
    /**
     * Bytes progress ({done, total, rate, eta}); with no total and no done (setProgress(null) or {}) the bar goes back to
     * indeterminate and the bytes line hides (P-localmodels hook 3).
     */
    setProgress(progress = null) {
      const { done = 0, total = 0, rate = null, eta = null } = progress || {};
      if (!progress || (!(Number(total) > 0) && !(Number(done) > 0))) {
        bar.classList.remove('is-determinate');
        bar.classList.add('is-indeterminate');
        bar.style.removeProperty('--hs-k-progress');
        for (const name of ['aria-valuenow', 'aria-valuemin', 'aria-valuemax']) bar.removeAttribute(name);
        progressText.hidden = true;
        progressText.textContent = '';
        return;
      }
      bar.classList.remove('is-indeterminate');
      bar.classList.add('is-determinate');
      const fraction = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0;
      bar.style.setProperty('--hs-k-progress', String(fraction));
      bar.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      progressText.hidden = false;
      const parts = [total > 0 ? `${fmt.bytes(done)} / ${fmt.bytes(total)}` : fmt.bytes(done)];
      if (rate) parts.push(`${fmt.bytes(rate)}/s`);
      if (eta !== null && eta !== undefined && Number.isFinite(Number(eta))) parts.push(fmt.duration(eta));
      progressText.textContent = parts.join(' · ');
    },
    appendLines(lines) { logViewer?.append(lines); },
    replaceLines(lines) { logViewer?.setLines(lines); },
    /** sheetTitle: the finished sheet's title (default "Finished" / "It didn’t finish"); title: the outcome line. */
    done({ ok = true, title: titleText = '', detail = '', actions: actionsList = [], sheetTitle = '' } = {}) { finish({ ok, titleText, detail, actionsList, sheetTitle }); },
    fail(error, { sheetTitle = '', title: titleText = '' } = {}) { finish({ ok: false, titleText: titleText || errorTitle(error), detail: error?.message || String(error || ''), actionsList: [], sheetTitle }); },
    close() { current?.close(null); },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Toasts (DESIGN §4.14)

function toastLayer() {
  let layer = doc().getElementById('hsToastLayer');
  if (!layer) {
    layer = h('div', { id: 'hsToastLayer', class: 'hs-k-toast-layer hs-ui', attrs: { 'aria-live': 'polite' } });
    doc().body.append(layer);
    globalThis.addEventListener?.('resize', () => placeToasts(), { passive: true });
  }
  return layer;
}

/**
 * Where the toast region sits, so a toast (a sticky error above all) never covers what the user acts on (w2check
 * hook 1, w3check hook 2, w4check hook 3):
 *  - a sheet is open: right under the sheet when there is room below it, else just under the sheet's title (never over
 *    the title or the sheet's buttons);
 *  - a page is open: bottom centre of the page area, clear of the header (title, capsules, scope pop-up, primary) and
 *    the toolbar;
 *  - the chat: top centre under the band (DESIGN §4.14).
 * The shell calls this when a page opens or closes; sheets call it when they open, resize or close.
 */
export function placeToasts() {
  const layer = doc()?.getElementById?.('hsToastLayer');
  if (!layer) return 'none';
  const top = sheetStack[sheetStack.length - 1];
  let place = doc().documentElement.classList.contains('hs-page-open') ? 'bottom' : 'top';
  layer.style.removeProperty('--hs-toast-top');
  if (top?.el?.isConnected) {
    const rect = top.el.getBoundingClientRect();
    const head = top.el.querySelector('.hs-k-sheet-head');
    const roomBelow = (globalThis.innerHeight || 0) - rect.bottom;
    const y = roomBelow >= 120 ? rect.bottom + 10 : rect.top + (head ? head.getBoundingClientRect().height : 48) + 6;
    layer.style.setProperty('--hs-toast-top', `${Math.round(Math.max(0, y))}px`);
    place = roomBelow >= 120 ? 'below-sheet' : 'in-sheet';
  }
  layer.dataset.place = place;
  return place;
}

/** The shared toast region (top centre under the band). The shell moves the chat's own toast into it, first, so chat
 *  and page toasts stack instead of replacing each other (f0fix UX-13). */
export function toastRegion() {
  const layer = toastLayer();
  if (!layer.dataset.hsWatch && typeof MutationObserver === 'function') {
    // The chat's toast is shown by chat-core (its hidden flag flips): keep the 3-toast limit then too.
    layer.dataset.hsWatch = '1';
    new MutationObserver(() => trimToasts(layer)).observe(layer, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  }
  placeToasts();
  return layer;
}

const TOAST_MAX = 3;

// At most 3 toasts show (DESIGN §4.14), the chat's included. The oldest page toast goes first, info/success/warning
// before a sticky error, so a page error is never pushed out by a routine notice.
function trimToasts(layer) {
  const page = [...layer.children].filter((node) => node.classList.contains('hs-k-toast') && !node.classList.contains('is-leaving'));
  const chat = [...layer.children].some((node) => node.id === 'operationToast' && !node.hidden) ? 1 : 0;
  let excess = page.length + chat - TOAST_MAX;
  const order = [...page.filter((node) => !node.classList.contains('is-error')), ...page.filter((node) => node.classList.contains('is-error'))];
  for (const node of order) {
    if (excess <= 0) break;
    node.remove();
    excess -= 1;
  }
}

/**
 * A page toast (DESIGN §4.14): info/success close after 4 s, warnings after 8 s, errors stay until closed; one optional
 * action. Drawn in the shared toast region with Capiz's line glyphs, up to 3 stacked. (It no longer goes through
 * chat-core's single __hsApp.toast slot, where the next chat notice silently replaced a sticky page error; f0fix UX-13.)
 */
export function toast({ kind = 'info', title = '', detail = '', action = null, duration } = {}) {
  const tone = ['success', 'warning', 'error', 'info'].includes(kind) ? kind : (kind === 'warn' ? 'warning' : kind === 'ok' ? 'success' : 'info');
  const layer = toastLayer();
  const glyph = tone === 'success' ? 'check' : tone === 'warning' ? 'warning' : tone === 'error' ? 'error' : 'info';
  const closeButton = h('button', { class: 'hs-k-toast-close', attrs: { type: 'button' }, aria: { label: c('toastDismiss') } }, icon('close', { size: 10 }));
  const actionLabel = String(action?.label || action?.title || '').trim();
  const run = typeof action?.onClick === 'function' ? action.onClick : (typeof action?.run === 'function' ? action.run : null);
  const actionButton = actionLabel && run ? button({ label: actionLabel, kind: 'plain', size: 'small', onClick: () => {
    close();
    try {
      const result = run();
      if (result && typeof result.catch === 'function') result.catch((error) => console.warn('Capiz kit: toast action failed', error));
    } catch (error) { console.warn('Capiz kit: toast action failed', error); }
  } }) : null;
  const node = h('div', { class: ['hs-k-toast', `is-${tone}`], role: tone === 'error' ? 'alert' : 'status', attrs: { 'aria-live': tone === 'error' ? 'assertive' : 'polite' } },
    h('span', { class: 'hs-k-toast-icon', attrs: { 'aria-hidden': 'true' } }, icon(glyph, { size: 14 })),
    h('div', { class: 'hs-k-toast-text' }, h('strong', { text: title || 'Capiz' }), detail ? h('p', { text: detail }) : null, actionButton?.el),
    closeButton);
  let timer = 0;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 160);
  }
  closeButton.addEventListener('click', close);
  layer.append(node);
  placeToasts();
  trimToasts(layer);
  const ms = duration === undefined || duration === null || !Number.isFinite(Number(duration))
    ? (tone === 'error' ? 0 : tone === 'warning' ? 8000 : 4000)
    : Math.max(0, Number(duration));
  if (ms > 0) timer = setTimeout(close, ms);
  return { close, el: node };
}

// ---------------------------------------------------------------------------------------------------------------
// States (DESIGN §3.7, §4.15-4.18)

/** Skeleton placeholders. kind: rows | cards | group | grid | mono | chart | columns. Appears after 150 ms (no flash). */
export function skeleton({ kind = 'rows', count = 6 } = {}) {
  const node = h('div', { class: ['hs-k-skel', `is-${kind}`], attrs: { 'aria-busy': 'true', 'aria-label': c('loading') }, role: 'status' });
  const n = Math.max(1, Number(count) || 1);
  for (let i = 0; i < n; i += 1) {
    if (kind === 'cards' || kind === 'grid') node.append(h('div', { class: 'hs-k-skel-card' }, h('span', { class: 'hs-k-skel-tile' }), h('span', { class: 'hs-k-skel-bar is-60' }), h('span', { class: 'hs-k-skel-bar is-90' }), h('span', { class: 'hs-k-skel-bar is-35' })));
    else if (kind === 'columns') node.append(h('div', { class: 'hs-k-skel-col' }, h('span', { class: 'hs-k-skel-bar is-60' }), h('span', { class: 'hs-k-skel-block' }), h('span', { class: 'hs-k-skel-block' })));
    else if (kind === 'mono') node.append(h('span', { class: 'hs-k-skel-bar', style: { width: `${40 + ((i * 37) % 55)}%` } }));
    else if (kind === 'chart') { node.append(h('div', { class: 'hs-k-skel-chart' })); break; }
    else node.append(h('div', { class: 'hs-k-skel-row' }, h('span', { class: 'hs-k-skel-dot' }), h('span', { class: 'hs-k-skel-lines' }, h('span', { class: 'hs-k-skel-bar is-60' }), h('span', { class: 'hs-k-skel-bar is-35' }))));
  }
  return node;
}

/** An empty state: 40 px glyph in a soft circle, title, explanation, up to two buttons. */
export function emptyState({ icon: glyph = 'tray', title = '', message = '', actions = [] } = {}) {
  const buttons = (actions || []).slice(0, 2).map((action) => elOf(action.el ? action : button({ kind: action.kind || 'secondary', ...action })));
  return h('div', { class: 'hs-k-empty', role: 'status' },
    h('span', { class: 'hs-k-empty-art', attrs: { 'aria-hidden': 'true' } }, icon(glyph, { size: 28 })),
    h('h2', { class: 'hs-k-empty-title', text: title }),
    message ? h('p', { class: 'hs-k-empty-text', text: message }) : null,
    buttons.length ? h('div', { class: 'hs-k-empty-actions' }, ...buttons) : null);
}

/** The title for an error kind (DESIGN §4.16). */
export function errorTitle(error) {
  const kind = error?.kind || (isAbort(error) ? 'aborted' : '');
  switch (kind) {
    case 'offline': case 'unauthorized': return c('errorOffline');
    case 'timeout': return c('errorTimeout');
    case 'readonly': return c('readOnlyTitle');
    case 'refused': case 'invalid': return c('errorRefused');
    case 'scope': case 'profile_unroutable': return c('errorScope');
    case 'not_found': return c('errorNotFound');
    case 'conflict': return c('errorConflict');
    case 'unavailable': return c('errorUnavailable');
    case 'unknown_method': return c('errorUnknownMethod');
    case 'server': return c('errorServer');
    case 'forbidden': return c('errorForbidden');
    default: return c('errorGeneric');
  }
}

/** An inline error card with Try again; a read-only refusal renders as readOnlyState instead (never as an error). */
export function errorState({ error, onRetry } = {}) {
  if (error?.kind === 'readonly') return readOnlyState({ tier: error.tier, host: error.host, what: error.host ? 'outbound' : 'write' });
  const message = String(error?.message || '').split(/\n\s*\n/)[0].slice(0, 600);
  const hint = error?.kind === 'not_found' ? c('errorNotFoundHint') : '';
  const retry = typeof onRetry === 'function' ? button({ label: c('retry'), kind: 'secondary', icon: 'refresh', onClick: () => onRetry() }) : null;
  return h('div', { class: ['hs-k-error', `is-${error?.kind || 'server'}`], role: 'alert' },
    h('span', { class: 'hs-k-error-icon' }, icon(error?.kind === 'offline' ? 'globe' : error?.kind === 'unknown_method' ? 'puzzle' : 'warning', { size: 18 })),
    h('div', { class: 'hs-k-error-text' }, h('h3', { text: errorTitle(error) }), message ? h('p', { text: message }) : null, hint ? h('p', { class: 'hs-k-error-hint', text: hint }) : null),
    retry?.el);
}

/** "Not loaded in the read-only test" (what: 'outbound' names the host; 'write'; 'never'). Never styled as an error. */
export function readOnlyState({ tier = null, host = '', what = 'write' } = {}) {
  const text = what === 'outbound'
    ? (host ? c('readOnlyOutbound', { host }) : c('readOnlyOutboundNoHost'))
    : what === 'never' ? c('readOnlyNever') : c('readOnlyWrite');
  return h('div', { class: 'hs-k-readonly', role: 'status', dataset: { tier: tier || '' } },
    h('span', { class: 'hs-k-readonly-icon', attrs: { 'aria-hidden': 'true' } }, icon(what === 'outbound' ? 'globe' : 'lock', { size: 18 })),
    h('div', null, h('h3', { text: c('readOnlyTitle') }), h('p', { text })));
}

/** "Not supported in Capiz" (DESIGN §4.17). kind: desktop-half | desktop-only. */
export function notInStudio({ kind = 'desktop-half' } = {}) {
  const only = kind === 'desktop-only';
  return infoCallout({ tone: 'neutral', icon: 'puzzle-off', title: only ? c('desktopOnlyTitle') : c('desktopHalfTitle'), text: only ? c('desktopOnlyText') : c('desktopHalfText') });
}

/** An information callout. tone: info | neutral | ok | warn | danger. */
export function infoCallout({ tone = 'info', title = '', text = '', action = null, icon: glyph } = {}) {
  const name = glyph || (tone === 'warn' ? 'warning' : tone === 'danger' ? 'error' : tone === 'ok' ? 'check' : 'info');
  const actionEl = action ? (action.el ? action.el : button({ label: action.label, kind: action.kind || 'plain', size: 'small', icon: action.icon, onClick: () => action.onClick?.() }).el) : null;
  return h('div', { class: ['hs-k-callout', `is-${tone}`] },
    h('span', { class: 'hs-k-callout-icon' }, icon(name, { size: 15 })),
    h('div', { class: 'hs-k-callout-text' }, title ? h('strong', { text: title }) : null, text ? h('p', { text }) : null),
    actionEl);
}

// ---------------------------------------------------------------------------------------------------------------
// Forms (DESIGN §4.19)

/** A labelled field: label above, help below, error below in danger. */
export function field({ label = '', help = '', control = null } = {}) {
  const controlEl = elOf(control);
  const id = controlEl?.id || `hsField${Math.random().toString(36).slice(2, 8)}`;
  const focusTarget = controlEl?.matches?.('input, textarea, select, button') ? controlEl : controlEl?.querySelector?.('input, textarea, select, button');
  if (focusTarget && !focusTarget.id) focusTarget.id = id;
  const labelEl = h('label', { class: 'hs-k-field-label', text: label, attrs: { for: focusTarget?.id || null } });
  const helpEl = h('p', { class: 'hs-k-field-help', text: help, hidden: !help });
  const errorEl = h('p', { class: 'hs-k-field-error', hidden: true, role: 'alert' });
  const node = h('div', { class: 'hs-k-field' }, label ? labelEl : null, controlEl, helpEl, errorEl);
  return {
    el: node,
    setError(text) {
      errorEl.replaceChildren(...(text ? [icon('error', { size: 12 }), h('span', { text })] : []));
      errorEl.hidden = !text;
      node.classList.toggle('has-error', Boolean(text));
      if (focusTarget) focusTarget.setAttribute('aria-invalid', text ? 'true' : 'false');
    },
    setHelp(text) { helpEl.textContent = String(text || ''); helpEl.hidden = !text; },
  };
}

/** A text field or text area. */
export function textInput({ value = '', placeholder = '', onInput = null, mono = false, multiline = false, rows = 4, type = 'text', disabled = false } = {}) {
  const node = multiline
    ? h('textarea', { class: ['hs-k-input', 'is-multiline', mono && 'is-mono'], placeholder, attrs: { rows, spellcheck: mono ? 'false' : 'true' } })
    : h('input', { class: ['hs-k-input', mono && 'is-mono'], type, placeholder, attrs: { spellcheck: mono ? 'false' : null, autocomplete: 'off' } });
  node.value = value ?? '';
  node.disabled = Boolean(disabled);
  if (typeof onInput === 'function') node.addEventListener('input', () => onInput(node.value));
  return {
    el: node,
    get value() { return node.value; },
    set(v) { node.value = v ?? ''; },
    setDisabled(on, reason = '') { node.disabled = Boolean(on); setTip(node, on ? reason : ''); },
    focus() { node.focus(); },
  };
}

/**
 * A checkbox with its label, for sheets and forms ("Don't ask again"; P-localmodels hook 3). onChange(checked).
 * Returns { el, input, checked, set(on), setDisabled(on, reason) }.
 */
export function checkbox({ label = '', checked = false, onChange = null, disabled = false, help = '' } = {}) {
  const input = h('input', { class: 'hs-k-check-input', type: 'checkbox' });
  input.checked = Boolean(checked);
  input.disabled = Boolean(disabled);
  const helpEl = help ? h('span', { class: 'hs-k-check-help', text: help }) : null;
  const node = h('label', { class: ['hs-k-check', disabled && 'is-disabled'] }, input,
    h('span', { class: 'hs-k-check-text' }, h('span', { class: 'hs-k-check-label', text: label }), helpEl));
  input.addEventListener('change', () => { if (typeof onChange === 'function') onChange(input.checked); });
  return {
    el: node,
    input,
    get checked() { return input.checked; },
    set(on) { input.checked = Boolean(on); },
    setDisabled(on, reason = '') { input.disabled = Boolean(on); node.classList.toggle('is-disabled', Boolean(on)); setTip(node, on ? reason : ''); },
  };
}

/**
 * A secret field: "Saved" placeholder when set, typing replaces, Clear for set values; never shows the value.
 * clearable: false hides Clear (where Hermes reads a blank value as "leave unchanged"; P-tools hook 1).
 */
export function secretInput({ isSet = false, placeholder = '', clearable = true } = {}) {
  const input = h('input', { class: 'hs-k-input is-secret', type: 'password', placeholder: isSet ? '••••••••  ' + c('secretSaved') : placeholder, attrs: { autocomplete: 'new-password', spellcheck: 'false' } });
  const clearButton = button({ label: c('secretClear'), kind: 'plain', size: 'small' });
  const note = h('span', { class: 'hs-k-secret-note', hidden: true });
  const node = h('div', { class: 'hs-k-secret' }, input, isSet && clearable ? clearButton.el : null, note);
  let cleared = false;
  const render = () => {
    note.hidden = !cleared;
    note.textContent = cleared ? c('secretCleared') : '';
    input.disabled = cleared;
    clearButton.setLabel(cleared ? c('secretUndo') : c('secretClear'));
  };
  clearButton.el.addEventListener('click', () => { cleared = !cleared; if (cleared) input.value = ''; render(); });
  return {
    el: node,
    input,
    get value() { return cleared ? '' : input.value; },
    get cleared() { return cleared; },
    reset() { cleared = false; input.value = ''; render(); },
    setDisabled(on, reason = '') {
      input.disabled = Boolean(on);
      // The reason (e.g. the read-only test) on the field itself too, not only on its Clear button (integ-matrix-a).
      if (on && reason) { input.title = reason; input.setAttribute('aria-description', reason); }
      else { input.removeAttribute('title'); input.removeAttribute('aria-description'); }
      clearButton.setDisabled(on, reason);
    },
  };
}

/** A token field (allowlists): Return or comma adds, Backspace on empty removes the last chip. */
export function chipsInput({ values = [], onChange = null, validate = null, placeholder = c('chipsPlaceholder') } = {}) {
  let list = [...values];
  const input = h('input', { class: 'hs-k-chips-input', type: 'text', placeholder, attrs: { autocomplete: 'off', spellcheck: 'false' } });
  const chips = h('span', { class: 'hs-k-chips-list' });
  const node = h('div', { class: 'hs-k-chips', on: { click: (event) => { if (event.target === node) input.focus(); } } }, chips, input);
  const render = () => {
    chips.replaceChildren(...list.map((value, index) => h('span', { class: 'hs-k-chip' }, h('span', { text: value }),
      h('button', { class: 'hs-k-chip-remove', aria: { label: c('removeChip', { value }) }, on: { click: () => remove(index) } }, icon('close', { size: 8 })))));
  };
  const emit = () => { if (typeof onChange === 'function') onChange([...list]); };
  const add = (raw) => {
    const parts = String(raw || '').split(/[\s,]+/).map((part) => part.trim()).filter(Boolean);
    let changed = false;
    for (const part of parts) {
      if (list.includes(part)) continue;
      if (typeof validate === 'function') {
        const verdict = validate(part);
        if (verdict === false || typeof verdict === 'string') { node.classList.add('has-error'); node.title = typeof verdict === 'string' ? verdict : ''; continue; }
      }
      list.push(part);
      changed = true;
    }
    if (changed) { node.classList.remove('has-error'); node.title = ''; render(); emit(); }
  };
  const remove = (index) => { list.splice(index, 1); render(); emit(); input.focus(); };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ',') {
      if (!input.value.trim()) return;
      event.preventDefault();
      add(input.value);
      input.value = '';
    } else if (event.key === 'Backspace' && !input.value && list.length) {
      remove(list.length - 1);
    }
  });
  input.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text') || '';
    if (/[\s,]/.test(text)) { event.preventDefault(); add(text); }
  });
  input.addEventListener('blur', () => { if (input.value.trim()) { add(input.value); input.value = ''; } });
  render();
  return { el: node, get values() { return [...list]; }, set(next) { list = [...(next || [])]; render(); } };
}

function enumOptions(fieldDef) {
  const raw = fieldDef.options || fieldDef.choices || fieldDef.enum || [];
  return raw.map((option) => (option && typeof option === 'object' ? { id: String(option.value ?? option.id), title: String(option.label ?? option.title ?? option.value ?? option.id) } : { id: String(option), title: String(option) }));
}

/**
 * A schema-driven form (plugin settings, provider config). fields: [{ key, label, type, help, value, options, required,
 * placeholder, is_set }]. Types: string/text → text, number/integer → number, boolean/bool → switch, enum/select →
 * pop-up, json → monospace JSON area, secret/password → secret field, list/array → chips.
 */
export function schemaForm({ fields = [], onSubmit = null } = {}) {
  const entries = [];
  const node = h('form', { class: 'hs-k-form', attrs: { novalidate: true } });
  for (const def of fields) {
    const type = String(def.type || 'string').toLowerCase();
    let control;
    let read;
    let initial = def.value;
    if (type === 'boolean' || type === 'bool') {
      initial = Boolean(def.value);
      control = toggle({ checked: initial, label: def.label });
      read = () => control.checked;
    } else if (type === 'enum' || type === 'select') {
      const options = enumOptions(def);
      initial = def.value === undefined || def.value === null ? '' : String(def.value);
      control = popup({ label: def.placeholder || def.label || '', items: options, value: initial || undefined });
      read = () => control.value ?? '';
    } else if (type === 'secret' || type === 'password') {
      control = secretInput({ isSet: Boolean(def.is_set), placeholder: def.placeholder || '', clearable: def.clearable !== false });
      read = () => control.value;
      initial = '';
    } else if (type === 'list' || type === 'array') {
      initial = Array.isArray(def.value) ? def.value.map(String) : [];
      control = chipsInput({ values: initial });
      read = () => control.values;
    } else if (type === 'json') {
      initial = def.value === undefined ? '' : (typeof def.value === 'string' ? def.value : JSON.stringify(def.value, null, 2));
      control = textInput({ value: initial, mono: true, multiline: true, rows: 6, placeholder: def.placeholder || '' });
      read = () => control.value;
    } else if (type === 'number' || type === 'integer' || type === 'float') {
      initial = def.value === undefined || def.value === null ? '' : String(def.value);
      control = textInput({ value: initial, type: 'text', placeholder: def.placeholder || '' });
      control.el.setAttribute('inputmode', 'decimal');
      read = () => control.value;
    } else {
      initial = def.value === undefined || def.value === null ? '' : String(def.value);
      control = textInput({ value: initial, multiline: type === 'text' && def.multiline !== false && String(initial).includes('\n'), placeholder: def.placeholder || '' });
      read = () => control.value;
    }
    const fieldHandle = field({ label: def.required ? `${def.label}` : def.label, help: def.help || '', control });
    if (type === 'boolean' || type === 'bool') fieldHandle.el.classList.add('is-inline');
    node.append(fieldHandle.el);
    entries.push({ def, type, control, read, initial, field: fieldHandle });
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const handle = {
    el: node,
    changedValues() {
      const out = {};
      for (const entry of entries) {
        if (entry.type === 'secret' || entry.type === 'password') continue;
        let value = entry.read();
        if (entry.type === 'number' || entry.type === 'integer' || entry.type === 'float') value = value === '' ? null : Number(value);
        if (entry.type === 'json') { if (value === entry.initial) continue; try { value = value.trim() ? JSON.parse(value) : null; } catch { continue; } out[entry.def.key] = value; continue; }
        const initial = entry.type === 'number' || entry.type === 'integer' || entry.type === 'float' ? (entry.initial === '' ? null : Number(entry.initial)) : entry.initial;
        if (!same(value, initial)) out[entry.def.key] = value;
      }
      return out;
    },
    changedSecrets() {
      const out = {};
      for (const entry of entries) {
        if (entry.type !== 'secret' && entry.type !== 'password') continue;
        if (entry.control.cleared) out[entry.def.key] = null;
        else if (entry.control.value) out[entry.def.key] = entry.control.value;
      }
      return out;
    },
    validate() {
      let ok = true;
      for (const entry of entries) {
        let error = '';
        const value = entry.read();
        if (entry.def.required && (entry.type !== 'secret' || !entry.def.is_set) && (value === '' || value === null || value === undefined || (Array.isArray(value) && !value.length))) error = c('fieldRequired');
        else if ((entry.type === 'number' || entry.type === 'integer' || entry.type === 'float') && value !== '' && !Number.isFinite(Number(value))) error = c('fieldNumber');
        else if (entry.type === 'json' && String(value).trim()) { try { JSON.parse(value); } catch { error = c('fieldJson'); } }
        entry.field.setError(error || null);
        if (error) ok = false;
      }
      return ok;
    },
    setDisabled(on, reason = '') { for (const entry of entries) entry.control.setDisabled?.(on, reason); },
    submit() {
      if (!handle.validate()) return false;
      if (typeof onSubmit === 'function') onSubmit({ values: handle.changedValues(), secrets: handle.changedSecrets() });
      return true;
    },
  };
  node.addEventListener('submit', (event) => { event.preventDefault(); handle.submit(); });
  return handle;
}

// ---------------------------------------------------------------------------------------------------------------
// Viewers (DESIGN §4.20)

function stripFrontmatterText(text) {
  const value = String(text || '');
  if (!value.startsWith('---')) return value;
  const end = value.indexOf('\n---', 3);
  if (end < 0) return value;
  const after = value.indexOf('\n', end + 4);
  return after < 0 ? '' : value.slice(after + 1);
}

/** Rendered, sanitised markdown. Links open in the default browser; remote images are dropped (CSP blocks them). */
export function markdown(text, { stripFrontmatter = false } = {}) {
  const source = stripFrontmatter ? stripFrontmatterText(text) : String(text || '');
  const node = h('div', { class: 'hs-k-md' });
  let html = '';
  try { html = sanitizeMarkdownHtml(renderMarkdown(source, { softBreaks: true })); } catch { html = ''; } // security round: strict markdown profile
  if (html) node.innerHTML = html; // sanitised by DOMPurify, markdown profile (lib/sanitizer.mjs)
  else node.textContent = source;
  for (const img of node.querySelectorAll('img')) {
    const src = img.getAttribute('src') || '';
    if (!/^(data:image\/|blob:)/i.test(src)) img.replaceWith(h('span', { class: 'hs-k-md-img-alt', text: img.getAttribute('alt') || c('imageUnavailable') }));
  }
  node.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link) return;
    const href = link.getAttribute('href') || '';
    event.preventDefault();
    if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) globalThis.HSNative?.call?.('shell.openExternal', { url: href }).catch?.(() => {});
  });
  return node;
}

function levelOf(line) {
  if (/\b(ERROR|CRITICAL|FATAL|Traceback)\b/.test(line)) return 'error';
  if (/\b(WARNING|WARN)\b/.test(line)) return 'warn';
  if (/\b(DEBUG|TRACE)\b/.test(line)) return 'debug';
  return '';
}

/** A monospace viewer for logs, scan output and sources: wrap toggle, Copy, level colouring, sticky auto-scroll. */
export function monoViewer({ lines = [], wrap = true, levels = false, maxLines = 2000, compact = false } = {}) {
  let list = [];
  const pre = h('div', { class: 'hs-k-mono-lines', role: 'log', tabIndex: 0 });
  const wrapToggle = h('button', { class: 'hs-k-btn is-plain is-small', text: c('wrapLines'), aria: { pressed: String(Boolean(wrap)) } });
  const copyButton = button({ label: c('copy'), kind: 'plain', size: 'small', icon: 'copy' });
  const bar = h('div', { class: 'hs-k-mono-bar' }, wrapToggle, copyButton.el);
  const node = h('div', { class: ['hs-k-monoview', wrap && 'is-wrap', compact && 'is-compact'] }, compact ? null : bar, pre);
  let stick = true;
  pre.addEventListener('scroll', () => { stick = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 24; }, { passive: true });
  const lineNode = (text) => {
    const level = levels ? levelOf(text) : '';
    return h('div', { class: ['hs-k-mono-line', level && `is-${level}`], text: text === '' ? ' ' : text });
  };
  const trim = () => {
    const extra = pre.children.length - maxLines;
    for (let i = 0; i < extra; i += 1) pre.firstElementChild?.remove();
    if (list.length > maxLines) list = list.slice(list.length - maxLines);
  };
  const scroll = () => { if (stick) pre.scrollTop = pre.scrollHeight; };
  const setLines = (next) => {
    list = (Array.isArray(next) ? next : String(next || '').split('\n')).map((line) => String(line ?? ''));
    if (list.length > maxLines) list = list.slice(list.length - maxLines);
    pre.replaceChildren(...list.map(lineNode));
    scroll();
  };
  const append = (more) => {
    const added = (Array.isArray(more) ? more : String(more || '').split('\n')).map((line) => String(line ?? ''));
    list.push(...added);
    for (const line of added) pre.append(lineNode(line));
    trim();
    scroll();
  };
  wrapToggle.addEventListener('click', () => {
    const on = !node.classList.contains('is-wrap');
    node.classList.toggle('is-wrap', on);
    wrapToggle.setAttribute('aria-pressed', String(on));
  });
  copyButton.el.addEventListener('click', async () => {
    const text = list.join('\n');
    try {
      if (globalThis.HSNative?.call) await globalThis.HSNative.call('clipboard.writeText', { text });
      else await navigator.clipboard.writeText(text);
      copyButton.setLabel(c('copied'));
      setTimeout(() => copyButton.setLabel(c('copy')), 1400);
    } catch { /* clipboard unavailable */ }
  });
  setLines(lines);
  return { el: node, setLines, append, get lines() { return [...list]; } };
}

// ---------------------------------------------------------------------------------------------------------------
// Read-only test (DESIGN §4.18)

/** Disable a write control for the read-only test ("Read-only test: changes are turned off."). No-op otherwise. */
// ---------------------------------------------------------------------------------------------------------------
// Stage 3 kit (DESIGN-3 §3.2-3.4, §12): agent avatars, avatar stacks, room tiles, the palette, popovers, split
// buttons, meters, attachment tiles, swatches and glyph pickers.
//
// Safety rules for everything below: untrusted text (agent names, catalog text, file names, labels) is cleaned
// (cleanText: lib/text-safety.mjs stripInvisibles, whitespace folded, capped by grapheme) and always set as text,
// never markup; pictures are <img> elements whose source must be data:image/… or blob: (isSafeImageSrc), so an SVG
// face is only ever decoded as an image and can never run script; colours and marks come from fixed tables.

const k = pageStrings('kit', {
  avatarAgent: 'Agent',
  avatarWorking: 'working',
  avatarNew: 'new reply',
  avatarWaiting: 'needs you',
  avatarOpening: 'opening',
  avatarUnavailable: 'not available',
  avatarOpen: 'open',
  stackMore: { one: '{count} more', other: '{count} more' },
  roomLabel: 'Room',
  paletteResults: { one: '{count} result', other: '{count} results' },
  paletteNothing: 'Nothing matches “{query}”.',
  paletteLoading: 'Loading…',
  splitMore: 'More options for {label}',
  attachmentRemove: 'Remove {name}',
  swatchAuto: 'Automatic',
  swatchAutoNamed: 'Automatic ({name})',
});

const graphemeSegmenter = (() => {
  try { return typeof Intl?.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null; } catch { return null; }
})();

/** The user-perceived characters of a string (Intl.Segmenter; code points as a fallback). */
export function graphemes(text) {
  const value = String(text ?? '');
  return graphemeSegmenter ? Array.from(graphemeSegmenter.segment(value), (part) => part.segment) : Array.from(value);
}

/**
 * Untrusted text made safe to show on one line: invisible, control and direction characters removed (lib/text-safety
 * classifies them by Unicode property; no hand-written list), whitespace runs folded to one space, capped at `max`
 * graphemes with "…". Huge inputs are cut before any work (8 code units per allowed grapheme).
 */
export function cleanText(value, max = 200) {
  if (value === null || value === undefined || typeof value === 'object' || typeof value === 'function') return '';
  const limit = Math.max(1, Math.floor(Number(max)) || 200);
  const text = stripInvisibles(String(value).slice(0, limit * 8)).replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  const parts = graphemes(text);
  return parts.length > limit ? `${parts.slice(0, limit - 1).join('').trimEnd()}…` : text;
}

const SAFE_IMAGE_SRC = /^(?:data:image\/(?:png|jpeg|webp|gif|avif|svg\+xml)[;,]|blob:)/i;
/** Only data:image/… and blob: URLs are drawn (CSP img-src allows exactly these plus app assets). */
export function isSafeImageSrc(src) {
  return typeof src === 'string' && src.length <= 8_000_000 && SAFE_IMAGE_SRC.test(src);
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** The twelve monogram hues (DESIGN-3 §3.4): fixed colours, the same in every theme. `mark` is the glyph colour. */
export const AVATAR_HUES = Object.freeze([
  { id: 'violet', name: 'Violet', top: '#876AF3', bottom: '#5A3DD6', mark: '#FFFFFF', rim: '#B29BFF' },
  { id: 'iris', name: 'Iris', top: '#6474EC', bottom: '#3F4FD0', mark: '#FFFFFF', rim: '#9EAAFF' },
  { id: 'azure', name: 'Azure', top: '#2C7CD8', bottom: '#1C63C6', mark: '#FFFFFF', rim: '#6CC2FF' },
  { id: 'teal', name: 'Teal', top: '#14897B', bottom: '#0A7367', mark: '#FFFFFF', rim: '#4FE6D0' },
  { id: 'jade', name: 'Jade', top: '#208B5A', bottom: '#127448', mark: '#FFFFFF', rim: '#62E0A4' },
  { id: 'lime', name: 'Lime', top: '#CDEA6A', bottom: '#86B02A', mark: '#1C1830', rim: '#E6F7A6' },
  { id: 'amber', name: 'Amber', top: '#FFD36B', bottom: '#E09A12', mark: '#1C1830', rim: '#FFE7A8' },
  { id: 'tangerine', name: 'Tangerine', top: '#C55F20', bottom: '#AD450B', mark: '#FFFFFF', rim: '#FFAC6B' },
  { id: 'coral', name: 'Coral', top: '#D44D54', bottom: '#BC323D', mark: '#FFFFFF', rim: '#FF9696' },
  { id: 'rose', name: 'Rose', top: '#CC4C86', bottom: '#B2326C', mark: '#FFFFFF', rim: '#FF99C8' },
  { id: 'orchid', name: 'Orchid', top: '#A558DD', bottom: '#8A3DCC', mark: '#FFFFFF', rim: '#E2A6FF' },
  { id: 'graphite', name: 'Graphite', top: '#80869A', bottom: '#454A5C', mark: '#FFFFFF', rim: '#B9BFD0' },
].map((hue) => Object.freeze(hue)));
const HUE_BY_ID = new Map(AVATAR_HUES.map((hue) => [hue.id, hue]));

/** A hue by id, else the automatic hue for a seed (the agent id): HUES[stableHash(seed) mod 12], kit.monogram's hash. */
export function avatarHue(hueId, seed = '') {
  return HUE_BY_ID.get(String(hueId || '')) || AVATAR_HUES[hashString(String(seed || '')) % AVATAR_HUES.length];
}

export const AVATAR_SIZES = Object.freeze([16, 20, 24, 28, 32, 44, 64, 96]);
function snapTo(sizes, value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return sizes.reduce((best, size) => (Math.abs(size - n) < Math.abs(best - n) ? size : best), sizes[0]);
}
export const AVATAR_STATES = Object.freeze(['idle', 'working', 'new', 'waiting', 'opening', 'unavailable']);

let avatarVisibilityWired = false;
function wireAvatarVisibility() {
  const d = doc();
  if (avatarVisibilityWired || !d?.documentElement) return;
  avatarVisibilityWired = true;
  // The working ring's sweep pauses while the window is hidden (DESIGN-3 §3.2).
  const sync = () => d.documentElement.classList.toggle('hs-k-window-hidden', d.visibilityState === 'hidden');
  d.addEventListener('visibilitychange', sync);
  sync();
}

function avatarLetters(picture, label, px) {
  const raw = cleanText(picture?.initials, 8) || initials(cleanText(label, 64) || '?');
  const parts = graphemes(raw).filter((g) => g.trim());
  // 1-2 graphemes; under 32 px only the first (DESIGN-3 §3.4).
  return parts.slice(0, px < 32 ? 1 : 2).join('') || '?';
}

/** Draws a resolved picture record into a disc element. Returns the kind actually drawn. */
function paintPicture(disc, picture, { px, label, seed, onImageError }) {
  disc.replaceChildren();
  for (const name of ['--hs-k-av-a', '--hs-k-av-b', '--hs-k-av-rim', '--hs-k-av-ink', '--hs-k-av-tint']) disc.style.removeProperty(name);
  const kind = String(picture?.kind || 'fallback');
  const src = isSafeImageSrc(picture?.src) ? picture.src : '';
  const color = HEX_COLOR.test(String(picture?.color || '')) ? picture.color : '';
  if (src) {
    if (kind === 'face' && color) disc.style.setProperty('--hs-k-av-tint', color);
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    img.className = 'hs-k-av-img';
    img.addEventListener('error', () => onImageError?.(), { once: true });
    img.src = src;
    disc.append(img);
    disc.dataset.kind = kind === 'face' ? 'face' : (kind === 'legacy-shape' ? 'legacy-shape' : 'image');
    return disc.dataset.kind;
  }
  if (kind === 'legacy-shape' && color) {
    disc.style.setProperty('--hs-k-av-a', color);
    disc.style.setProperty('--hs-k-av-b', color);
    disc.style.setProperty('--hs-k-av-rim', color);
    const ink = contrastInk(color);
    disc.style.setProperty('--hs-k-av-ink', ink);
    disc.append(h('span', { class: 'hs-k-av-letters', text: avatarLetters(picture, label, px) }));
    disc.dataset.kind = 'legacy-shape';
    return 'legacy-shape';
  }
  const hue = avatarHue(kind === 'monogram' ? picture?.hue : '', picture?.seed || seed || label);
  disc.style.setProperty('--hs-k-av-a', hue.top);
  disc.style.setProperty('--hs-k-av-b', hue.bottom);
  disc.style.setProperty('--hs-k-av-rim', hue.rim);
  disc.style.setProperty('--hs-k-av-ink', hue.mark);
  const mark = kind === 'monogram' && MARK_IDS.includes(String(picture?.mark || '')) ? String(picture.mark) : '';
  if (mark) {
    const glyph = h('span', { class: 'hs-k-av-mark' });
    glyph.innerHTML = iconSVG(`mark:${mark}`, Math.max(8, Math.round(px * 0.5))); // trusted: shipped glyph markup only (icons.mjs)
    disc.append(glyph);
  } else {
    disc.append(h('span', { class: 'hs-k-av-letters', text: avatarLetters(picture, label, px) }));
  }
  disc.dataset.kind = kind === 'monogram' ? 'monogram' : 'fallback';
  return disc.dataset.kind;
}

function contrastInk(hexColor) {
  const n = parseInt(hexColor.slice(1), 16);
  const lin = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return (1.05 / (lum + 0.05)) >= ((lum + 0.05) / 0.0573) ? '#FFFFFF' : '#1C1830';
}

/** The words a state adds to the owner's accessible name ('' for idle). */
export function avatarStateWords({ state = 'idle', open = false } = {}) {
  const words = [];
  if (state === 'working') words.push(k('avatarWorking'));
  else if (state === 'new') words.push(k('avatarNew'));
  else if (state === 'waiting') words.push(k('avatarWaiting'));
  else if (state === 'opening') words.push(k('avatarOpening'));
  else if (state === 'unavailable') words.push(k('avatarUnavailable'));
  if (open) words.push(k('avatarOpen'));
  return words.join(', ');
}

/**
 * One avatar for every agent, everywhere (DESIGN-3 §3.2). picture: the resolved record from team/identity.mjs
 * resolvePicture ({kind:'image'|'monogram'|'face'|'legacy-shape'|'fallback', src?, hue?, mark?, initials?, seed?,
 * color?}); a record with a data:/blob: `src` is drawn as an <img>, otherwise a monogram disc from the hue table.
 * state: idle | working | new | waiting | opening | unavailable (always also put into the accessible name in words).
 * interactive: a <button> (the caller adds the click); otherwise role="img".
 * Returns { el, set({picture?, state?, open?, label?}), dispose() }.
 */
export function agentAvatar({ picture = null, size = 28, state = 'idle', label = '', open = false, interactive = false, seed = '' } = {}) {
  wireAvatarVisibility();
  const px = snapTo(AVATAR_SIZES, size, 28);
  const current = { picture, state: AVATAR_STATES.includes(state) ? state : 'idle', open: Boolean(open), label: cleanText(label, 80) };
  const disc = h('span', { class: 'hs-k-av-disc', attrs: { 'aria-hidden': 'true' } });
  const ring = h('span', { class: 'hs-k-av-ring', attrs: { 'aria-hidden': 'true' } });
  const dotEl = h('span', { class: 'hs-k-av-dot', attrs: { 'aria-hidden': 'true' } });
  const spin = h('span', { class: 'hs-k-av-spin', attrs: { 'aria-hidden': 'true' } }, h('span', { class: 'hs-k-av-spin-dots' }));
  const node = h(interactive ? 'button' : 'span', {
    class: ['hs-k-av', px <= 24 && 'is-small', interactive && 'is-interactive'],
    style: { '--hs-k-av': `${px}px` },
    dataset: { size: px },
  }, disc, ring, dotEl, spin);
  if (!interactive) node.setAttribute('role', 'img');
  let spinShownAt = 0;
  let spinTimer = 0;
  let disposed = false;

  function syncSpinner() {
    clearTimeout(spinTimer);
    spinTimer = 0;
    const want = current.state === 'opening';
    const shown = node.classList.contains('is-spinning');
    if (want && !shown) {
      // Shown after 150 ms, so a quick open never flashes a spinner (DESIGN-3 §3.2).
      spinTimer = setTimeout(() => { if (!disposed && current.state === 'opening') { node.classList.add('is-spinning'); spinShownAt = Date.now(); } }, 150);
    } else if (!want && shown) {
      // …and kept at least 300 ms once shown.
      const left = 300 - (Date.now() - spinShownAt);
      if (left > 0) spinTimer = setTimeout(() => { if (current.state !== 'opening') node.classList.remove('is-spinning'); }, left);
      else node.classList.remove('is-spinning');
    }
  }

  function paint() {
    paintPicture(disc, current.picture, {
      px, label: current.label, seed,
      onImageError: () => { if (!disposed) paintPicture(disc, { kind: 'fallback', initials: current.picture?.initials }, { px, label: current.label, seed }); },
    });
  }

  function render() {
    node.dataset.state = current.state;
    node.classList.toggle('is-open', current.open);
    const name = current.label || k('avatarAgent');
    const words = avatarStateWords(current);
    node.setAttribute('aria-label', words ? `${name}, ${words}` : name);
    syncSpinner();
  }

  paint();
  render();
  return {
    el: node,
    set(partial = {}) {
      if (disposed) return;
      if ('label' in partial) current.label = cleanText(partial.label, 80);
      if ('picture' in partial && partial.picture !== current.picture) {
        current.picture = partial.picture;
        paint();
        disc.classList.remove('is-changing');
        void disc.offsetWidth;
        disc.classList.add('is-changing');
      } else if ('label' in partial && (!current.picture?.src)) {
        paint();
      }
      if ('state' in partial) current.state = AVATAR_STATES.includes(partial.state) ? partial.state : 'idle';
      if ('open' in partial) current.open = Boolean(partial.open);
      render();
    },
    get state() { return current.state; },
    dispose() {
      disposed = true;
      clearTimeout(spinTimer);
      node.remove();
    },
  };
}

function pictureEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if ('picture' in entry || 'label' in entry) return { picture: entry.picture ?? null, label: entry.label ?? '', state: entry.state, seed: entry.seed ?? entry.profile ?? '' };
  return { picture: entry, label: entry.label ?? '', seed: entry.seed ?? '' };
}

function listText(names) {
  try { return new Intl.ListFormat(undefined, { style: 'long', type: 'conjunction' }).format(names); } catch { return names.join(', '); }
}

/**
 * Overlapping avatars (DESIGN-3 §12): `pictures` = [{picture, label, state?} | picture record], at most `max` shown
 * (when there are more, max − 1 avatars and "+n"), 30 % overlap with a page-coloured gap ring. One accessible name.
 */
export function avatarStack({ pictures = [], max = 4, size = 24 } = {}) {
  const items = (Array.isArray(pictures) ? pictures : []).slice(0, 200).map(pictureEntry).filter(Boolean);
  const limit = Math.max(1, Math.min(12, Math.floor(Number(max)) || 4));
  const shown = items.length > limit ? items.slice(0, limit - 1) : items;
  const extra = items.length - shown.length;
  const px = snapTo(AVATAR_SIZES, size, 24);
  const node = h('span', { class: 'hs-k-stack', role: 'img', style: { '--hs-k-av': `${px}px` } });
  for (const item of shown) {
    const avatar = agentAvatar({ picture: item.picture, size: px, label: item.label, state: item.state, seed: item.seed });
    avatar.el.removeAttribute('role');
    avatar.el.removeAttribute('aria-label');
    avatar.el.setAttribute('aria-hidden', 'true');
    node.append(avatar.el);
  }
  if (extra > 0) node.append(h('span', { class: 'hs-k-stack-more', attrs: { 'aria-hidden': 'true' }, text: `+${extra}` }));
  const names = shown.map((item) => cleanText(item.label, 64)).filter(Boolean);
  if (extra > 0) names.push(k('stackMore', { count: extra }));
  node.setAttribute('aria-label', names.length ? listText(names) : k('avatarAgent'));
  return { el: node, count: items.length };
}

export const ROOM_TILE_SIZES = Object.freeze([20, 24, 44]);

/**
 * A room's tile (DESIGN-3 §3.3): a rounded square (radius 28 %), so a room never looks like an agent. The room's own
 * picture (data:/blob:), else a mosaic of the first four members' pictures (one member: a half tile and a neutral
 * half). members: [{picture, label} | picture record].
 */
export function roomTile({ members = [], picture = null, size = 24, label = '' } = {}) {
  const px = snapTo(ROOM_TILE_SIZES, size, 24);
  const name = cleanText(label, 80) || k('roomLabel');
  const node = h('span', { class: 'hs-k-room', role: 'img', style: { '--hs-k-room': `${px}px` }, aria: { label: name } });
  const src = isSafeImageSrc(picture?.src) ? picture.src : '';
  if (src) {
    const img = new Image();
    img.alt = '';
    img.draggable = false;
    img.className = 'hs-k-room-img';
    img.src = src;
    node.dataset.cells = 'picture';
    node.append(img);
    return { el: node };
  }
  const list = (Array.isArray(members) ? members : []).slice(0, 4).map(pictureEntry).filter(Boolean);
  node.dataset.cells = String(list.length);
  if (!list.length) {
    node.append(h('span', { class: 'hs-k-room-empty' }, icon('room', { size: Math.max(10, Math.round(px * 0.55)) })));
    return { el: node };
  }
  list.forEach((entry, index) => {
    const cell = h('span', { class: 'hs-k-room-cell', dataset: { cell: String(index) } });
    const cellSrc = isSafeImageSrc(entry.picture?.src) ? entry.picture.src : '';
    if (cellSrc) {
      const img = new Image();
      img.alt = '';
      img.draggable = false;
      img.src = cellSrc;
      img.addEventListener('error', () => img.remove(), { once: true });
      cell.append(img);
    }
    const hue = avatarHue(entry.picture?.kind === 'monogram' ? entry.picture?.hue : '', entry.picture?.seed || entry.seed || entry.label);
    cell.style.setProperty('--hs-k-av-a', hue.top);
    cell.style.setProperty('--hs-k-av-b', hue.bottom);
    cell.style.setProperty('--hs-k-av-ink', hue.mark);
    if (!cellSrc && px >= 44) cell.append(h('span', { class: 'hs-k-room-letter', text: avatarLetters(entry.picture, entry.label, 16) }));
    node.append(cell);
  });
  if (list.length === 1) node.append(h('span', { class: 'hs-k-room-cell is-neutral' }));
  return { el: node };
}

// ---------- palette (combobox + listbox; DESIGN-3 §5.3 switcher, §7.5 "/" palette) ----------

function foldText(value) {
  return cleanText(value, 400).normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
}

/** How well an item matches a folded query: 0 title prefix, 1 word or keyword prefix, 2 contains, null no match. */
export function paletteTier(item, query) {
  const q = foldText(query);
  if (!q) return 0;
  const title = foldText(item?.title);
  if (title.startsWith(q)) return 0;
  const words = title.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const keywords = (Array.isArray(item?.keywords) ? item.keywords : []).slice(0, 20).map(foldText);
  if (words.some((word) => word.startsWith(q)) || keywords.some((word) => word.startsWith(q))) return 1;
  const hay = [title, foldText(item?.subtitle), foldText(item?.meta), ...keywords].join('\n');
  return hay.includes(q) ? 2 : null;
}

/** Items per palette section that are ever considered (a huge catalog cannot stall typing). */
export const PALETTE_SECTION_MAX = 500;

/**
 * Filter and rank palette sections (pure; node-tested). Prefix matches come first, then the rest, stable inside each
 * tier; empty sections hide; a `pinned` section (the switcher's More) keeps all its items whatever the query.
 */
export function paletteFilter(sections, query = '') {
  const q = foldText(query);
  const out = [];
  for (const section of Array.isArray(sections) ? sections : []) {
    if (!section || !Array.isArray(section.items)) continue;
    let items = section.items.slice(0, PALETTE_SECTION_MAX).filter((item) => item && item.id !== undefined && item.id !== null);
    if (q && !section.pinned) {
      items = items.map((item, index) => ({ item, index, tier: paletteTier(item, q) }))
        .filter((entry) => entry.tier !== null)
        .sort((a, b) => a.tier - b.tier || a.index - b.index)
        .map((entry) => entry.item);
    }
    if (items.length) out.push({ ...section, items });
  }
  return out;
}

/** True when a query matched nothing outside pinned sections. */
export function paletteNothingMatches(filtered, query) {
  return Boolean(foldText(query)) && !filtered.some((section) => !section.pinned && section.items.length);
}

/** The modifier a pick carries: 'cmd' (⌘), 'option' (⌥), 'shift', 'control' or null. */
export function paletteModifier(event = {}) {
  if (event.metaKey) return 'cmd';
  if (event.altKey) return 'option';
  if (event.shiftKey) return 'shift';
  if (event.ctrlKey) return 'control';
  return null;
}

/**
 * The palette's keyboard state machine (pure; node-tested). state: {active, count}. Returns {active, handled,
 * action?: 'pick'|'close', modifier?}. ↑/↓ (and ⌃P/⌃N) wrap, ⌘↑/⌘↓ jump to the ends, Page Up/Down move 5, ⏎ picks with
 * its modifier, ⇥ picks as 'tab' when the palette completes on Tab, Esc closes. IME composition is never handled.
 */
export function paletteKey(state = {}, event = {}, { tabCompletes = false } = {}) {
  const count = Math.max(0, Math.floor(Number(state.count)) || 0);
  const active = count ? Math.min(Math.max(Math.floor(Number(state.active)) || 0, 0), count - 1) : -1;
  const key = String(event.key || '');
  if (event.isComposing || key === 'Process' || event.keyCode === 229) return { active, handled: false };
  const ctrlOnly = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  const down = key === 'ArrowDown' || (ctrlOnly && key.toLowerCase() === 'n');
  const up = key === 'ArrowUp' || (ctrlOnly && key.toLowerCase() === 'p');
  if ((down || up) && event.metaKey) return { active: count ? (down ? count - 1 : 0) : -1, handled: true };
  if (down) return { active: count ? (active + 1) % count : -1, handled: true };
  if (up) return { active: count ? (active - 1 + count) % count : -1, handled: true };
  if (key === 'PageDown') return { active: count ? Math.min(count - 1, active + 5) : -1, handled: true };
  if (key === 'PageUp') return { active: count ? Math.max(0, active - 5) : -1, handled: true };
  // s3-kit-fix M1: a held key's auto-repeat never picks again (it is swallowed); only a fresh press picks.
  if (key === 'Enter') return active >= 0 && !event.repeat ? { active, handled: true, action: 'pick', modifier: paletteModifier(event) } : { active, handled: true };
  if (key === 'Tab' && tabCompletes && !event.shiftKey && !event.metaKey && !event.altKey && !event.ctrlKey) {
    return active >= 0 && !event.repeat ? { active, handled: true, action: 'pick', modifier: 'tab' } : { active, handled: true };
  }
  if (key === 'Escape') return { active, handled: true, action: 'close' };
  return { active, handled: false };
}

let paletteSeq = 0;
const openPalettes = new Set(); // M2: open palettes (a sheet closes them when it opens)

/**
 * A palette (DESIGN-3 §12): { title, placeholder, sections:[{id, title, pinned?, items:[{id, title, subtitle, meta,
 * leading, keywords?, disabled?}]}], onPick(item, {modifier}), hints:[{keys, label}], mode: 'float' | 'attached',
 * anchor, emptyText(query), onClose(reason), tabCompletes, maxRows }.
 * - 'float' (the switcher): its own search field, centred over `anchor` (default: the main column) at 18 % of the
 *   window height; Esc or a click outside closes and focus returns where it was.
 * - 'attached' (the composer "/" palette): no field of its own; it sits above `anchor`, the caller feeds the typed text
 *   with setQuery() and forwards keys with handleKey(event) → true when handled.
 * Item text is cleaned and set as text; `leading` is an icon name or a kit node (an agentAvatar). Nothing runs on
 * hover; a pick closes the palette unless onPick returns false.
 * Returns { el, open(), close(reason), isOpen(), setQuery(q), query(), setSections(s), setLoading(on), setTitle(t),
 * handleKey(event), active(), dispose() }.
 */
export function palette({ title = '', placeholder = '', sections = [], onPick = null, hints = [], mode = 'float', anchor = null, emptyText = null, onClose = null, tabCompletes = false, maxRows = 8 } = {}) {
  const uid = `hsPal${(paletteSeq += 1)}`;
  const attached = mode === 'attached';
  let allSections = Array.isArray(sections) ? sections : [];
  let filtered = [];
  let flat = [];
  let activeIndex = 0;
  let queryText = '';
  let loading = false;
  let openState = false;
  let previousFocus = null;
  let announceTimer = 0;
  let closeTimer = 0;

  const input = attached ? null : h('input', {
    class: 'hs-k-pal-input',
    type: 'text',
    placeholder: cleanText(placeholder, 120),
    attrs: { role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'true', 'aria-controls': `${uid}List`, autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false' },
  });
  const titleEl = h('div', { class: 'hs-k-pal-title', id: `${uid}Title`, text: cleanText(title, 120) });
  const list = h('div', { class: 'hs-k-pal-list', id: `${uid}List`, role: 'listbox', aria: { labelledby: `${uid}Title` } });
  const empty = h('div', { class: 'hs-k-pal-empty', hidden: true });
  const live = h('div', { class: 'hs-k-visually-hidden', role: 'status', aria: { live: 'polite' } });
  const hintsEl = h('div', { class: 'hs-k-pal-hints', attrs: { 'aria-hidden': 'true' } });
  const head = attached ? null : h('label', { class: 'hs-k-pal-head' }, icon('search', { size: 14 }), input);
  const panel = h('div', {
    class: ['hs-k-pal', attached ? 'is-attached' : 'is-float'],
    role: attached ? null : 'dialog',
    aria: attached ? null : { labelledby: `${uid}Title` },
    style: { '--hs-k-pal-rows': String(Math.max(3, Math.min(16, Math.floor(Number(maxRows)) || 8))) },
  }, titleEl, head, list, empty, hintsEl, live);
  const layer = h('div', { class: 'hs-k-pal-layer hs-ui' }, panel);

  function renderHints() {
    hintsEl.replaceChildren(...(Array.isArray(hints) ? hints : []).slice(0, 6).map((hint) => h('span', { class: 'hs-k-pal-hint' },
      h('kbd', { text: cleanText(hint?.keys, 12) }), h('span', { text: cleanText(hint?.label, 40) }))));
    hintsEl.hidden = !hintsEl.childElementCount;
  }

  function leadingOf(item) {
    const lead = item.leading;
    if (!lead) return null;
    if (typeof lead === 'string') return hasIcon(lead) ? icon(lead, { size: 16 }) : null;
    return elOf(lead);
  }

  function render() {
    filtered = loading ? [] : paletteFilter(allSections, queryText);
    flat = filtered.flatMap((section) => section.items.filter((item) => !item.disabled));
    if (activeIndex >= flat.length) activeIndex = flat.length ? flat.length - 1 : 0;
    const nodes = [];
    if (loading) {
      const group = h('div', { class: 'hs-k-pal-group', role: 'group', aria: { label: k('paletteLoading') } });
      for (let i = 0; i < 3; i += 1) group.append(h('div', { class: 'hs-k-pal-skel', attrs: { 'aria-hidden': 'true' } }, h('span', { class: 'hs-k-skel-dot' }), h('span', { class: 'hs-k-skel-bar' })));
      nodes.push(group);
    }
    let flatIndex = 0;
    filtered.forEach((section, sIndex) => {
      const headId = `${uid}S${sIndex}`;
      const group = h('div', { class: 'hs-k-pal-group', role: 'group', aria: { labelledby: headId } },
        h('div', { class: 'hs-k-pal-sec', id: headId, text: cleanText(section.title, 80) }));
      for (const item of section.items) {
        const disabled = Boolean(item.disabled);
        const myIndex = disabled ? -1 : flatIndex;
        if (!disabled) flatIndex += 1;
        const option = h('div', {
          class: ['hs-k-pal-item', disabled && 'is-disabled'],
          id: `${uid}O${sIndex}_${section.items.indexOf(item)}`,
          role: 'option',
          aria: { selected: String(!disabled && myIndex === activeIndex), disabled: disabled ? 'true' : null },
          dataset: { index: String(myIndex), id: String(item.id) },
        },
        h('span', { class: 'hs-k-pal-lead' }, leadingOf(item)),
        h('span', { class: 'hs-k-pal-text' },
          h('span', { class: 'hs-k-pal-item-title', text: cleanText(item.title, 200) }),
          item.subtitle ? h('span', { class: 'hs-k-pal-item-sub', text: cleanText(item.subtitle, 200) }) : null),
        item.meta ? h('span', { class: 'hs-k-pal-meta', text: cleanText(item.meta, 40) }) : null);
        group.append(option);
      }
      nodes.push(group);
    });
    list.replaceChildren(...nodes);
    const nothing = !loading && (paletteNothingMatches(filtered, queryText) || !flat.length);
    empty.hidden = !nothing;
    empty.textContent = nothing ? (typeof emptyText === 'function' ? cleanText(emptyText(cleanText(queryText, 80)), 160) : k('paletteNothing', { query: cleanText(queryText, 80) })) : '';
    syncActive();
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => { if (openState) live.textContent = nothing ? empty.textContent : k('paletteResults', { count: flat.length }); }, 250);
  }

  function syncActive() {
    let activeId = '';
    for (const option of list.querySelectorAll('.hs-k-pal-item')) {
      const on = Number(option.dataset.index) === activeIndex && option.dataset.index !== '-1';
      option.setAttribute('aria-selected', String(on));
      option.classList.toggle('is-active', on);
      if (on) { activeId = option.id; option.scrollIntoView?.({ block: 'nearest' }); }
    }
    const owner = input || controlOwner();
    if (input) {
      if (activeId) input.setAttribute('aria-activedescendant', activeId); else input.removeAttribute('aria-activedescendant');
    } else if (owner) {
      if (activeId) owner.setAttribute('aria-activedescendant', activeId); else owner.removeAttribute('aria-activedescendant');
    }
  }

  // s3-fix (s3-rev-a11y-1): an attached palette's field is the element that names the list in aria-controls: the
  // anchor itself, or a field inside it (the composer's message field inside its card), so VoiceOver hears the option.
  function controlOwner() {
    if (!(anchor instanceof Element)) return null;
    if (anchor.getAttribute('aria-controls') === list.id) return anchor;
    for (const node of anchor.querySelectorAll('[aria-controls]')) if (node.getAttribute('aria-controls') === list.id) return node;
    return null;
  }

  // M1: one pick at a time; a second Return, Tab or click while an async onPick is pending is ignored.
  let picking = false;
  async function pick(index, modifier = null) {
    const item = flat[index];
    if (!item || !openState || picking) return;
    picking = true;
    let keep = false;
    try { keep = (await onPick?.(item, { modifier })) === false; } catch (error) { console.warn('Capiz kit: palette action failed', error?.message); } finally { picking = false; }
    if (!keep) close('pick');
  }

  function handleKey(event) {
    if (!openState) return false;
    const result = paletteKey({ active: activeIndex, count: flat.length }, event, { tabCompletes });
    if (!result.handled) {
      if (!attached && event.key === 'Tab') { event.preventDefault?.(); return true; } // focus stays in the field
      return false;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    activeIndex = result.active < 0 ? 0 : result.active;
    syncActive();
    if (result.action === 'pick') void pick(activeIndex, result.modifier);
    else if (result.action === 'close') close('escape');
    return true;
  }

  function position() {
    if (!openState) return;
    const view = doc().defaultView || globalThis;
    const vw = view.innerWidth || 1280;
    const vh = view.innerHeight || 800;
    const box = (anchor instanceof Element ? anchor : doc().querySelector('main.shell, #hsPageHost, body'))?.getBoundingClientRect?.() || { left: 0, top: 0, width: vw, height: vh, bottom: vh };
    const width = Math.max(240, Math.min(560, (box.width || vw) - (attached ? 0 : 32)));
    panel.style.width = `${width}px`;
    if (attached) {
      panel.style.left = `${Math.round(Math.min(Math.max(8, box.left), vw - width - 8))}px`;
      panel.style.top = '';
      panel.style.bottom = `${Math.round(Math.max(8, vh - box.top + 8))}px`;
    } else {
      panel.style.left = `${Math.round(Math.min(Math.max(8, box.left + ((box.width || vw) - width) / 2), vw - width - 8))}px`;
      panel.style.top = `${Math.round(vh * 0.18)}px`;
      panel.style.bottom = '';
    }
  }

  const onPointerMove = (event) => {
    const option = event.target instanceof Element ? event.target.closest('.hs-k-pal-item') : null;
    const index = option ? Number(option.dataset.index) : -1;
    if (index >= 0 && index !== activeIndex) { activeIndex = index; syncActive(); }
  };
  const onClick = (event) => {
    const option = event.target instanceof Element ? event.target.closest('.hs-k-pal-item') : null;
    const index = option ? Number(option.dataset.index) : -1;
    if (index >= 0) { activeIndex = index; syncActive(); void pick(index, paletteModifier(event)); }
  };
  const onOutside = (event) => {
    if (!openState) return;
    const target = event.target;
    if (panel.contains(target)) return;
    if (attached && anchor instanceof Element && anchor.contains(target)) return;
    close('outside');
  };
  const onResize = () => position();

  list.addEventListener('mousemove', onPointerMove);
  list.addEventListener('mousedown', (event) => event.preventDefault()); // focus stays in the field
  list.addEventListener('click', onClick);
  input?.addEventListener('input', () => { queryText = input.value; activeIndex = 0; render(); });
  input?.addEventListener('keydown', (event) => { handleKey(event); });

  function open() {
    if (openState) return handle;
    clearTimeout(closeTimer);
    openState = true;
    picking = false; // a pick that never settled cannot leave a reopened palette dead
    openPalettes.add(handle);
    previousFocus = doc().activeElement;
    layer.classList.remove('is-closing');
    (doc().getElementById('hsSheetLayer')?.parentElement || doc().body).append(layer);
    renderHints();
    render();
    position();
    panel.classList.remove('is-entering');
    void panel.offsetWidth;
    panel.classList.add('is-entering');
    doc().addEventListener('mousedown', onOutside, true);
    (doc().defaultView || globalThis).addEventListener('resize', onResize);
    if (input) setTimeout(() => { if (openState) input.focus({ preventScroll: true }); }, 0);
    return handle;
  }

  function close(reason = 'close') {
    if (!openState) return;
    openState = false;
    openPalettes.delete(handle);
    clearTimeout(announceTimer);
    doc().removeEventListener('mousedown', onOutside, true);
    (doc().defaultView || globalThis).removeEventListener('resize', onResize);
    const owner = input ? null : controlOwner();
    if (owner) owner.removeAttribute('aria-activedescendant');
    layer.classList.add('is-closing');
    const reduce = doc().documentElement.classList.contains('hs-reduced-motion');
    closeTimer = setTimeout(() => layer.remove(), reduce ? 80 : 100);
    const focusInside = layer.contains(doc().activeElement) || doc().activeElement === doc().body;
    if (!attached && focusInside && previousFocus?.isConnected) previousFocus.focus?.({ preventScroll: true });
    try { onClose?.(reason); } catch { /* the caller's hook never breaks closing */ }
  }

  const handle = {
    el: panel,
    list,
    open,
    close,
    isOpen: () => openState,
    setQuery(text) { queryText = String(text ?? ''); if (input && input.value !== queryText) input.value = queryText; activeIndex = 0; if (openState) render(); },
    query: () => queryText,
    setSections(next) { allSections = Array.isArray(next) ? next : []; if (openState) render(); },
    setLoading(on) { loading = Boolean(on); if (openState) render(); },
    setTitle(text) { titleEl.textContent = cleanText(text, 120); },
    setPlaceholder(text) { if (input) input.placeholder = cleanText(text, 120); },
    handleKey,
    active: () => flat[activeIndex] || null,
    /** The list's id, for an attached caller's aria-controls (the composer field). */
    listId: `${uid}List`,
    dispose() { close('dispose'); clearTimeout(closeTimer); layer.remove(); },
  };
  return handle;
}

// ---------- popover ----------

/**
 * Where a popover goes (pure; node-tested). anchor: {left, top, right, bottom}; size: {width, height}; view: {width,
 * height}. Tries `placement` (bottom|top|left|right), flips to the opposite side when it does not fit and the opposite
 * fits better, then clamps along the other axis inside an 8 px margin. Returns {left, top, side, arrow} (arrow =
 * offset of the arrow's centre along the popover edge, kept 14 px from the corners).
 */
export function placePopover(anchor, size, view, placement = 'bottom', gap = 10) {
  const margin = 8;
  const opposite = { bottom: 'top', top: 'bottom', left: 'right', right: 'left' };
  let side = opposite[placement] ? placement : 'bottom';
  const room = {
    bottom: view.height - anchor.bottom - gap - margin,
    top: anchor.top - gap - margin,
    right: view.width - anchor.right - gap - margin,
    left: anchor.left - gap - margin,
  };
  const need = side === 'top' || side === 'bottom' ? size.height : size.width;
  if (room[side] < need && room[opposite[side]] > room[side]) side = opposite[side];
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  let left;
  let top;
  let arrow;
  if (side === 'top' || side === 'bottom') {
    const centre = (anchor.left + anchor.right) / 2;
    left = clamp(centre - size.width / 2, margin, view.width - size.width - margin);
    top = side === 'bottom' ? anchor.bottom + gap : anchor.top - gap - size.height;
    top = clamp(top, margin, view.height - size.height - margin);
    arrow = clamp(centre - left, 14, size.width - 14);
  } else {
    const centre = (anchor.top + anchor.bottom) / 2;
    top = clamp(centre - size.height / 2, margin, view.height - size.height - margin);
    left = side === 'right' ? anchor.right + gap : anchor.left - gap - size.width;
    left = clamp(left, margin, view.width - size.width - margin);
    arrow = clamp(centre - top, 14, size.height - 14);
  }
  return { left: Math.round(left), top: Math.round(top), side, arrow: Math.round(arrow) };
}

const popoverStack = [];

/**
 * A popover (DESIGN-3 §12): { anchor, content, placement, width, onClose(reason), role: 'dialog', label } →
 * { el, body, close, reposition, isOpen }. An arrow points at the anchor; focus moves inside and is held there (Tab
 * cycles); Esc or a click outside closes (the anchor's own click is left to the caller, so it can toggle); it flips at
 * the window edges and follows resizes. Focus returns to the anchor when it closes from inside.
 */
export function popover({ anchor, content = null, placement = 'bottom', width = 0, onClose = null, role = 'dialog', label = '' } = {}) {
  const target = anchor instanceof Element ? anchor : (anchor?.currentTarget instanceof Element ? anchor.currentTarget : elOf(anchor));
  const arrow = h('span', { class: 'hs-k-pop-arrow', attrs: { 'aria-hidden': 'true' } });
  const body = h('div', { class: 'hs-k-pop-body' });
  const safeRole = ['dialog', 'group', 'region'].includes(role) ? role : 'dialog';
  const node = h('div', { class: 'hs-k-pop hs-ui', role: safeRole, tabIndex: -1, aria: { label: cleanText(label, 120) || null } }, arrow, body);
  const w = Number(width);
  if (w > 0) node.style.width = `${Math.round(w)}px`;
  body.append(...[].concat(content || []).map(elOf).filter(Boolean));
  let openState = true;
  const previous = doc().activeElement;
  const focusHold = holdKitFocus(node, () => focusables(node)[0] || node);

  function reposition() {
    if (!openState || !node.isConnected) return;
    const view = doc().defaultView || globalThis;
    const vw = view.innerWidth || 1280;
    const vh = view.innerHeight || 800;
    if (!w) node.style.width = '';
    node.style.maxWidth = `${vw - 16}px`;
    node.style.maxHeight = `${vh - 16}px`;
    const rect = target?.getBoundingClientRect?.() || { left: vw / 2, right: vw / 2, top: vh / 3, bottom: vh / 3 };
    const box = node.getBoundingClientRect();
    const spot = placePopover(rect, { width: box.width, height: box.height }, { width: vw, height: vh }, placement);
    node.style.left = `${spot.left}px`;
    node.style.top = `${spot.top}px`;
    node.dataset.side = spot.side;
    node.style.setProperty('--hs-k-pop-arrow', `${spot.arrow}px`);
  }

  function onKey(event) {
    if (popoverStack[popoverStack.length - 1] !== handle) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close('escape');
    } else if (event.key === 'Tab') {
      const items = focusables(node);
      if (!items.length) { event.preventDefault(); node.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (doc().activeElement === first || doc().activeElement === node)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && doc().activeElement === last) { event.preventDefault(); first.focus(); }
    }
  }
  function onOutside(event) {
    if (popoverStack[popoverStack.length - 1] !== handle) return;
    const t = event.target;
    if (node.contains(t) || (target && target.contains?.(t))) return;
    close('outside');
  }
  let frame = 0;
  const onResize = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(reposition); };

  function close(reason = 'close') {
    if (!openState) return;
    openState = false;
    focusHold.stop();
    doc().removeEventListener('keydown', onKey, true);
    doc().removeEventListener('mousedown', onOutside, true);
    (doc().defaultView || globalThis).removeEventListener('resize', onResize);
    cancelAnimationFrame(frame);
    const index = popoverStack.indexOf(handle);
    if (index >= 0) popoverStack.splice(index, 1);
    const focusWasInside = node.contains(doc().activeElement);
    node.remove();
    if (focusWasInside || reason === 'escape') {
      const back = target?.isConnected ? target : (previous?.isConnected ? previous : null);
      back?.focus?.({ preventScroll: true });
    }
    try { onClose?.(reason); } catch { /* never break closing */ }
  }

  const handle = { el: node, body, close, reposition, isOpen: () => openState };
  (doc().getElementById('hsSheetLayer')?.parentElement || doc().body).append(node);
  popoverStack.push(handle);
  reposition();
  doc().addEventListener('keydown', onKey, true);
  setTimeout(() => { if (openState) doc().addEventListener('mousedown', onOutside, true); }, 0);
  (doc().defaultView || globalThis).addEventListener('resize', onResize);
  focusHold.start();
  setTimeout(() => { if (openState) (focusables(node)[0] || node).focus({ preventScroll: true }); }, 0);
  return handle;
}

// ---------- split button ----------

/**
 * A split button (DESIGN-3 §12): { label, icon, kind, onClick, menu, disabled, disabledReason, size }. One Tab stop
 * (the main part); ↓ (or ⌥↓) on it, or a click on the ▾ part, opens the native menu (`menu`: items, or a function
 * returning items or a promise of them; same item shape as showMenu, subtitles included).
 */
export function splitButton({ label = '', icon: glyph, kind = 'secondary', onClick, menu = [], disabled = false, disabledReason = '', size = 'regular' } = {}) {
  const main = button({ label, icon: glyph, kind, size, onClick, className: 'hs-k-split-main' });
  const more = h('button', {
    class: ['hs-k-btn', `is-${kind}`, size === 'small' ? 'is-small' : (size === 'large' ? 'is-large' : null), 'hs-k-split-more'],
    tabIndex: -1,
    aria: { label: k('splitMore', { label: cleanText(label, 60) }), haspopup: 'menu' },
  }, icon('chevron-down', { size: 10 }));
  const node = h('div', { class: ['hs-k-split', `is-${kind}`], role: 'group', aria: { label: cleanText(label, 80) || null } }, main.el, more);
  let menuOpen = false;
  async function openMenu() {
    if (menuOpen || main.disabled) return null;
    menuOpen = true;
    try {
      const items = typeof menu === 'function' ? await menu() : menu;
      return Array.isArray(items) && items.length ? await showMenu(items, node) : null;
    } finally {
      menuOpen = false;
    }
  }
  more.addEventListener('click', (event) => { event.preventDefault(); void openMenu(); });
  main.el.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && !event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); void openMenu(); }
  });
  const handle = {
    el: node,
    main,
    openMenu,
    setLabel(text) { main.setLabel(text); node.setAttribute('aria-label', cleanText(text, 80)); more.setAttribute('aria-label', k('splitMore', { label: cleanText(text, 60) })); },
    setBusy(on) { main.setBusy(on); more.disabled = Boolean(on) || main.disabled; },
    setDisabled(on, reason = '') { main.setDisabled(on, reason); more.disabled = Boolean(on); setTip(more, on ? reason : ''); node.classList.toggle('is-disabled', Boolean(on)); },
  };
  if (disabled) handle.setDisabled(true, disabledReason);
  return handle;
}

// ---------- meter ----------

/** The tone of a meter value (pure): 'danger' at or over tones.danger, 'warn' at or over tones.warn, else 'normal'.
 * Thresholds are in the value's own unit; defaults 75 % and 90 % of max. Bad input counts as 0. */
export function meterTone(value, max = 100, tones = {}) {
  const top = Number(max) > 0 ? Number(max) : 1;
  const raw = Number(value);
  const v = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), top) : 0;
  const warn = Number.isFinite(Number(tones?.warn)) && tones?.warn !== null ? Number(tones.warn) : top * 0.75;
  const danger = Number.isFinite(Number(tones?.danger)) && tones?.danger !== null ? Number(tones.danger) : top * 0.9;
  if (v >= danger) return 'danger';
  if (v >= warn) return 'warn';
  return 'normal';
}

/** A meter (DESIGN-3 §12): { value, max, tones:{warn, danger}, label, showValue } with role="meter". */
export function meter({ value = 0, max = 100, tones = {}, label = '', showValue = false } = {}) {
  const fill = h('span', { class: 'hs-k-meter-fill' });
  const valueEl = h('span', { class: 'hs-k-meter-value', attrs: { 'aria-hidden': 'true' } });
  const node = h('div', { class: 'hs-k-meter', role: 'meter' }, h('span', { class: 'hs-k-meter-track' }, fill), valueEl);
  const state = { value, max, tones, label };
  function render() {
    const top = Number(state.max) > 0 ? Number(state.max) : 1;
    const raw = Number(state.value);
    const v = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), top) : 0;
    const pct = Math.round((v / top) * 100);
    const tone = meterTone(v, top, state.tones);
    node.className = `hs-k-meter is-${tone}`;
    node.setAttribute('aria-valuemin', '0');
    node.setAttribute('aria-valuemax', String(top));
    node.setAttribute('aria-valuenow', String(v));
    node.setAttribute('aria-valuetext', fmt.pct(v / top));
    node.setAttribute('aria-label', cleanText(state.label, 80));
    node.dataset.tone = tone;
    fill.style.setProperty('--hs-k-meter', `${pct}%`);
    valueEl.textContent = showValue ? fmt.pct(v / top) : '';
    valueEl.hidden = !showValue;
  }
  render();
  return {
    el: node,
    set(partial = {}) { Object.assign(state, partial); render(); },
    tone: () => node.dataset.tone,
  };
}

// ---------- attachment tile ----------

const ATTACHMENT_ICONS = Object.freeze({ image: 'image', file: 'file', capture: 'capture', link: 'link' });

/**
 * An attachment tile (DESIGN-3 §12): { kind: image|file|capture|link, name, size (bytes or text), thumb (data:/blob:),
 * capsules: [text | {text, tone}], error, onOpen, onRemove }. One Tab stop; Return or a click opens; Delete or
 * Backspace removes when focused (as does the × button). Returns { el, set(partial), remove() }.
 */
export function attachmentTile({ kind = 'file', name = '', size = null, thumb = '', capsules = [], error = '', onOpen = null, onRemove = null } = {}) {
  const safeKind = ATTACHMENT_ICONS[kind] ? kind : 'file';
  const state = { name: cleanText(name, 160), size, thumb, capsules, error: cleanText(error, 160) };
  const media = h('span', { class: 'hs-k-att-media', attrs: { 'aria-hidden': 'true' } });
  const nameEl = h('span', { class: 'hs-k-att-name' });
  const metaEl = h('span', { class: 'hs-k-att-meta' });
  const capsEl = h('span', { class: 'hs-k-att-caps' });
  const errorEl = h('span', { class: 'hs-k-att-error' });
  const main = h('button', { class: 'hs-k-att-main' }, media, h('span', { class: 'hs-k-att-text' }, nameEl, h('span', { class: 'hs-k-att-line' }, metaEl, capsEl), errorEl));
  const removeBtn = typeof onRemove === 'function' ? h('button', { class: 'hs-k-att-remove', tabIndex: -1 }, icon('close', { size: 10 })) : null;
  const node = h('div', { class: ['hs-k-att', `is-${safeKind}`, 'is-entering'], role: 'group' }, main, removeBtn);
  let removed = false;

  function render() {
    const sizeText = typeof state.size === 'number' && Number.isFinite(state.size) ? fmt.bytes(state.size) : cleanText(state.size, 40);
    nameEl.textContent = state.name;
    metaEl.textContent = sizeText;
    media.replaceChildren();
    if (isSafeImageSrc(state.thumb)) {
      const img = new Image();
      img.alt = '';
      img.draggable = false;
      img.src = state.thumb;
      img.addEventListener('error', () => { img.remove(); media.append(icon(ATTACHMENT_ICONS[safeKind], { size: 18 })); }, { once: true });
      media.append(img);
      media.classList.add('has-thumb');
    } else {
      media.classList.remove('has-thumb');
      media.append(icon(ATTACHMENT_ICONS[safeKind], { size: 18 }));
    }
    const caps = (Array.isArray(state.capsules) ? state.capsules : []).slice(0, 3).map((cap) => (typeof cap === 'string' ? { text: cap } : cap)).filter((cap) => cap && cleanText(cap.text, 24));
    capsEl.replaceChildren(...caps.map((cap) => capsule({ text: cleanText(cap.text, 24), tone: ['ok', 'warn', 'danger', 'neutral'].includes(cap.tone) ? cap.tone : 'neutral' })));
    errorEl.textContent = state.error;
    errorEl.hidden = !state.error;
    node.classList.toggle('has-error', Boolean(state.error));
    const parts = [state.name, sizeText, ...caps.map((cap) => cleanText(cap.text, 24)), state.error].filter(Boolean);
    main.setAttribute('aria-label', parts.join(', '));
    node.setAttribute('aria-label', state.name);
    if (removeBtn) removeBtn.setAttribute('aria-label', k('attachmentRemove', { name: state.name }));
  }

  function remove() {
    if (removed) return;
    removed = true;
    node.classList.remove('is-entering');
    node.classList.add('is-leaving');
    const reduce = doc().documentElement.classList.contains('hs-reduced-motion');
    setTimeout(() => node.remove(), reduce ? 0 : 120);
  }
  function requestRemove() {
    if (removed || typeof onRemove !== 'function') return;
    const next = main.closest('.hs-k-att')?.nextElementSibling?.querySelector?.('.hs-k-att-main') || main.closest('.hs-k-att')?.previousElementSibling?.querySelector?.('.hs-k-att-main');
    try { onRemove(handle); } catch (error) { console.warn('Capiz kit: remove failed', error?.message); }
    next?.focus?.({ preventScroll: true });
  }

  main.addEventListener('click', (event) => { if (typeof onOpen === 'function') onOpen(handle, event); });
  main.addEventListener('keydown', (event) => {
    if ((event.key === 'Delete' || event.key === 'Backspace') && !event.metaKey && !event.altKey && !event.ctrlKey) {
      event.preventDefault();
      requestRemove();
    }
  });
  removeBtn?.addEventListener('click', (event) => { event.stopPropagation(); requestRemove(); });
  setTimeout(() => node.classList.remove('is-entering'), 200);
  render();
  const handle = {
    el: node,
    kind: safeKind,
    set(partial = {}) {
      if ('name' in partial) state.name = cleanText(partial.name, 160);
      if ('size' in partial) state.size = partial.size;
      if ('thumb' in partial) state.thumb = partial.thumb;
      if ('capsules' in partial) state.capsules = partial.capsules;
      if ('error' in partial) state.error = cleanText(partial.error, 160);
      render();
    },
    remove,
    focus() { main.focus({ preventScroll: true }); },
  };
  return handle;
}

// ---------- swatches and glyph pickers (radio grids) ----------

/**
 * The next index in a radio grid for a key (pure; node-tested): ←/→ move one and wrap, ↑/↓ move a row (↓ into a
 * shorter last row lands on its last item), Home/End jump to the ends. RTL swaps ← and →. null = not a grid key.
 */
export function gridMove(index, key, count, columns, { rtl = false } = {}) {
  const n = Math.max(0, Math.floor(Number(count)) || 0);
  if (!n) return null;
  const cols = Math.max(1, Math.floor(Number(columns)) || 1);
  const i = Math.min(Math.max(Math.floor(Number(index)) || 0, 0), n - 1);
  const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
  const back = rtl ? 'ArrowRight' : 'ArrowLeft';
  if (key === forward) return (i + 1) % n;
  if (key === back) return (i - 1 + n) % n;
  if (key === 'ArrowDown') {
    if (i + cols < n) return i + cols;
    return Math.floor(i / cols) < Math.floor((n - 1) / cols) ? n - 1 : i;
  }
  if (key === 'ArrowUp') return i - cols >= 0 ? i - cols : i;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  return null;
}

function radioGrid({ items, value, columns, onChange, label, className, renderItem }) {
  let current = value;
  let disabled = false;
  const cols = Math.max(1, Math.min(16, Math.floor(Number(columns)) || 1));
  const node = h('div', { class: className, role: 'radiogroup', style: { '--hs-k-grid-cols': String(cols) }, aria: { label: cleanText(label, 80) || null } });
  const radios = items.map((item, index) => {
    const radio = h('button', { class: `${className}-item`, role: 'radio', dataset: { id: String(item.id) }, aria: { label: item.label } }, renderItem(item));
    radio.addEventListener('click', () => select(index, true));
    radio.title = item.label;
    node.append(radio);
    return radio;
  });
  function sync() {
    let checkedIndex = items.findIndex((item) => item.id === current);
    radios.forEach((radio, index) => {
      const on = index === checkedIndex;
      radio.setAttribute('aria-checked', String(on));
      radio.classList.toggle('is-checked', on);
      radio.disabled = disabled;
    });
    if (checkedIndex < 0) checkedIndex = 0;
    radios.forEach((radio, index) => { radio.tabIndex = index === checkedIndex ? 0 : -1; });
  }
  function select(index, notify) {
    const item = items[index];
    if (!item || disabled) return;
    const changed = item.id !== current;
    current = item.id;
    sync();
    radios[index].focus({ preventScroll: true });
    if (changed && notify && typeof onChange === 'function') onChange(item.id);
  }
  node.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const at = radios.indexOf(doc().activeElement);
    if (at < 0) return;
    if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); select(at, true); return; }
    const rtl = (doc().documentElement.dir || '').toLowerCase() === 'rtl';
    const next = gridMove(at, event.key, radios.length, cols, { rtl });
    if (next === null) return;
    event.preventDefault();
    select(next, true);
  });
  sync();
  return {
    el: node,
    get value() { return current; },
    set(next) { current = next; sync(); },
    setDisabled(on, reason = '') { disabled = Boolean(on); setTip(node, on ? reason : ''); sync(); },
  };
}

function swatchStops(a, b) {
  const top = HEX_COLOR.test(String(a || '')) ? a : '';
  const bottom = HEX_COLOR.test(String(b || '')) ? b : top;
  return top ? { a: top, b: bottom || top } : null;
}

/**
 * Colour swatches (DESIGN-3 §12): { items:[{id, label, a, b}], value, auto:{label, resolved}, onChange, columns,
 * label }. A radiogroup of 22 px wells with 2-D arrow keys; `auto` adds a first "Automatic" well that shows what it
 * resolves to (resolved: an item id or {a, b}); its id is 'auto'. Colours must be #rrggbb.
 */
export function swatches({ items = [], value, auto = null, onChange, columns = 7, label = '' } = {}) {
  const list = (Array.isArray(items) ? items : []).slice(0, 48).map((item) => ({ id: item.id, label: cleanText(item.label, 40) || String(item.id), stops: swatchStops(item.a, item.b) }));
  if (auto) {
    const resolved = typeof auto.resolved === 'string' ? list.find((item) => item.id === auto.resolved) : null;
    const stops = resolved ? resolved.stops : swatchStops(auto.resolved?.a, auto.resolved?.b);
    const autoName = cleanText(auto.label, 40) || (resolved ? k('swatchAutoNamed', { name: resolved.label }) : k('swatchAuto'));
    list.unshift({ id: 'auto', label: autoName, stops, auto: true });
  }
  return radioGrid({
    items: list, value, columns, onChange, label, className: 'hs-k-sw',
    renderItem: (item) => {
      const well = h('span', { class: ['hs-k-sw-well', !item.stops && 'is-empty'], attrs: { 'aria-hidden': 'true' } });
      if (item.stops) { well.style.setProperty('--hs-k-sw-a', item.stops.a); well.style.setProperty('--hs-k-sw-b', item.stops.b); }
      if (item.auto) well.append(h('span', { class: 'hs-k-sw-auto', text: 'A' }));
      return well;
    },
  });
}

/**
 * A glyph picker (DESIGN-3 §12): { items:[{id, label, glyph | text}], value, columns, onChange, label }. A radiogroup
 * grid of 28 px tiles; `glyph` is an icon name (unknown names draw nothing), `text` is shown as text (≤ 2 graphemes).
 */
export function glyphPicker({ items = [], value, columns = 8, onChange, label = '' } = {}) {
  const list = (Array.isArray(items) ? items : []).slice(0, 64).map((item) => ({
    id: item.id,
    label: cleanText(item.label, 40) || String(item.id),
    glyph: typeof item.glyph === 'string' && hasIcon(item.glyph) ? item.glyph : '',
    text: graphemes(cleanText(item.text, 8)).slice(0, 2).join(''),
  }));
  return radioGrid({
    items: list, value, columns, onChange, label, className: 'hs-k-gp',
    renderItem: (item) => (item.glyph ? icon(item.glyph, { size: 16 }) : h('span', { class: 'hs-k-gp-text', attrs: { 'aria-hidden': 'true' }, text: item.text })),
  });
}

export function disableForReadOnly(handle, reason = '') {
  if (!hermes.readOnly) return false;
  const text = reason || READ_ONLY_REASON();
  if (handle && typeof handle.setDisabled === 'function') handle.setDisabled(true, text);
  else {
    const node = elOf(handle);
    if (node) {
      node.disabled = true;
      node.title = text;
      node.setAttribute('aria-description', text);
      node.classList.add('is-readonly-disabled');
    }
  }
  return true;
}

export const readOnlyReason = READ_ONLY_REASON;
export { HermesError };
