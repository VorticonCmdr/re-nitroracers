// Small controls: buttons, tabs, segmented controls, tooltips, toasts, popovers, states, split panes.
import { h, listen, clamp } from './dom.js';
import { icon } from './icons.js';

// ---------------------------------------------------------------- buttons
/**
 * button({ icon, label, title, kbd, onClick, variant: 'ghost'|'solid'|'accent'|'subtle', size: 'sm'|'md', pressed })
 * Icon-only buttons need `title` (used as aria-label and tooltip).
 */
export function button({ icon: ic, label, title, kbd, onClick, variant = 'ghost', size = 'md', pressed, cls = '', attrs = {} } = {}) {
  const b = h('button.btn', {
    type: 'button', class: `btn-${variant} btn-${size} ${label ? '' : 'btn-icon'} ${cls}`,
    attrs: { 'aria-label': !label ? title : null, 'aria-pressed': pressed == null ? null : String(!!pressed), 'data-tip': title || null, 'data-kbd': kbd || null, ...attrs },
    on: onClick ? { click: onClick } : undefined,
  }, ic ? icon(ic, size === 'sm' ? 14 : 16) : null, label ? h('span', label) : null);
  b.setPressed = (v) => b.setAttribute('aria-pressed', String(!!v));
  b.setIcon = (name) => { const old = b.querySelector('svg'); const n = icon(name, size === 'sm' ? 14 : 16); if (old) old.replaceWith(n); else b.prepend(n); };
  return b;
}

export const kbd = (...keys) => h('span.kbds', keys.map((k) => h('kbd', k)));

// ---------------------------------------------------------------- tabs
/**
 * createTabs({ items: [{ id, label, icon?, badge?, title? }], value, onChange, size }) -> { el, set(id), setItems(items), value }
 * ARIA tablist with roving tabindex; ←/→ move, Home/End.
 */
export function createTabs({ items = [], value, onChange, size = 'md', ariaLabel = 'Views' } = {}) {
  const el = h('div.tabs', { role: 'tablist', 'aria-label': ariaLabel, class: `tabs-${size}` });
  let cur = value;
  function render() {
    el.replaceChildren(...items.map((it) => {
      const sel = it.id === cur;
      return h('button.tab', {
        type: 'button', role: 'tab', id: `tab-${it.id}`, 'aria-selected': String(sel), tabindex: sel ? '0' : '-1',
        attrs: { 'data-tip': it.title || null }, dataset: { id: it.id },
        on: { click: () => api.set(it.id, true) },
      }, it.icon ? icon(it.icon, 14) : null, h('span', it.label), it.badge != null ? h('span.tab-badge', String(it.badge)) : null);
    }));
  }
  el.addEventListener('keydown', (e) => {
    const i = items.findIndex((x) => x.id === cur);
    let j = null;
    if (e.key === 'ArrowRight') j = (i + 1) % items.length;
    else if (e.key === 'ArrowLeft') j = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') j = 0; else if (e.key === 'End') j = items.length - 1;
    if (j != null) { e.preventDefault(); api.set(items[j].id, true); el.querySelector(`[data-id="${CSS.escape(items[j].id)}"]`)?.focus(); }
  });
  const api = {
    el,
    get value() { return cur; },
    set(id, fire = false) { if (id === cur) return; cur = id; render(); if (fire) onChange?.(id); },
    setItems(next, v = cur) { items = next; cur = v; render(); },
  };
  render();
  return api;
}

// ---------------------------------------------------------------- segmented
/**
 * createSegmented({ items: [{ value, label?, icon?, title? }], value, onChange, size: 'sm'|'md', ariaLabel })
 * -> { el, set(value), value }   (radiogroup semantics)
 */
export function createSegmented({ items = [], value, onChange, size = 'sm', ariaLabel = '' } = {}) {
  const el = h('div.seg', { role: 'radiogroup', 'aria-label': ariaLabel, class: `seg-${size}` });
  let cur = value;
  const btns = items.map((it) => h('button.seg-item', {
    type: 'button', role: 'radio', attrs: { 'aria-label': it.label ? null : it.title, 'data-tip': it.title || null },
    on: { click: () => api.set(it.value, true) },
  }, it.icon ? icon(it.icon, 14) : null, it.label ? h('span', it.label) : null));
  el.append(...btns);
  function sync() { items.forEach((it, i) => { btns[i].setAttribute('aria-checked', String(it.value === cur)); btns[i].tabIndex = it.value === cur ? 0 : -1; }); }
  el.addEventListener('keydown', (e) => {
    const i = items.findIndex((x) => x.value === cur);
    let j = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % items.length;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + items.length) % items.length;
    if (j != null) { e.preventDefault(); e.stopPropagation(); api.set(items[j].value, true); btns[j].focus(); }
  });
  const api = { el, get value() { return cur; }, set(v, fire = false) { if (v === cur) return; cur = v; sync(); if (fire) onChange?.(v); } };
  sync();
  return api;
}

// ---------------------------------------------------------------- tooltips (delegated, one element)
let tipEl = null, tipTarget = null, tipTimer = 0;
export function installTooltips(root = document) {
  tipEl = h('div.tooltip', { role: 'tooltip', 'aria-hidden': 'true' });
  document.body.append(tipEl);
  const show = (t) => {
    const text = t.getAttribute('data-tip');
    if (!text) return;
    const k = t.getAttribute('data-kbd');
    tipEl.replaceChildren(h('span', text), k ? h('span.tooltip-kbd', k.split(' ').map((x) => h('kbd', x))) : null);
    tipEl.classList.add('show');
    const r = t.getBoundingClientRect(), tr = tipEl.getBoundingClientRect();
    let top = r.bottom + 8, left = r.left + r.width / 2 - tr.width / 2;
    if (top + tr.height > innerHeight - 4) top = r.top - tr.height - 8;
    left = clamp(left, 6, innerWidth - tr.width - 6);
    tipEl.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };
  const hide = () => { clearTimeout(tipTimer); tipTarget = null; tipEl.classList.remove('show'); };
  root.addEventListener('pointerover', (e) => {
    const t = e.target.closest?.('[data-tip]');
    if (t === tipTarget) return;
    hide();
    if (!t || e.pointerType === 'touch') return;
    tipTarget = t;
    tipTimer = setTimeout(() => tipTarget === t && t.isConnected && show(t), 450);
  });
  root.addEventListener('pointerdown', hide, true);
  root.addEventListener('keydown', hide, true);
  root.addEventListener('scroll', hide, true);
  root.addEventListener('focusin', (e) => { const t = e.target.closest?.('[data-tip]'); if (t && t.matches(':focus-visible')) { tipTarget = t; show(t); } });
  root.addEventListener('focusout', hide);
}

// ---------------------------------------------------------------- toasts
let toastHost = null;
/** toast(message, { kind: 'info'|'success'|'error', timeout = 3500, action: { label, run } }) -> dismiss() */
export function toast(message, { kind = 'info', timeout = 3500, action } = {}) {
  if (!toastHost) { toastHost = h('div.toasts', { role: 'status', 'aria-live': 'polite' }); document.body.append(toastHost); }
  const ic = kind === 'error' ? 'alert' : kind === 'success' ? 'info' : 'info';
  const t = h('div.toast', { class: `toast-${kind}` }, icon(ic, 16),
    h('div.toast-msg', message),
    action ? h('button.btn.btn-subtle.btn-sm', { type: 'button', on: { click: () => { action.run(); dismiss(); } } }, action.label) : null,
    h('button.btn.btn-ghost.btn-sm.btn-icon', { type: 'button', 'aria-label': 'Dismiss', on: { click: () => dismiss() } }, icon('x', 14)));
  toastHost.append(t);
  requestAnimationFrame(() => t.classList.add('in'));
  let timer = timeout ? setTimeout(() => dismiss(), timeout) : 0;
  function dismiss() { clearTimeout(timer); t.classList.remove('in'); setTimeout(() => t.remove(), 200); }
  return dismiss;
}

// ---------------------------------------------------------------- popover
/**
 * popover(anchor, content, { placement: 'bottom-start'|'bottom-end'|'top-start'|'top-end', onClose }) -> close()
 * Closes on outside click / Escape. Content gets focus-trapped lightly (first focusable focused).
 */
export function popover(anchor, content, { placement = 'bottom-start', onClose, cls = '' } = {}) {
  const el = h('div.popover', { class: cls, role: 'dialog' }, content);
  document.body.append(el);
  const place = () => {
    const r = anchor.getBoundingClientRect(), pr = el.getBoundingClientRect();
    const [side, align] = placement.split('-');
    let top = side === 'top' ? r.top - pr.height - 6 : r.bottom + 6;
    if (side !== 'top' && top + pr.height > innerHeight - 8) top = Math.max(8, r.top - pr.height - 6);
    if (side === 'top' && top < 8) top = r.bottom + 6;
    let left = align === 'end' ? r.right - pr.width : r.left;
    left = clamp(left, 8, innerWidth - pr.width - 8);
    el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };
  place();
  requestAnimationFrame(() => { el.classList.add('in'); el.querySelector('[autofocus], button, input, [tabindex="0"]')?.focus(); });
  const offs = [
    listen(document, 'pointerdown', (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(); }, true),
    listen(document, 'keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); anchor.focus?.(); } }, true),
    listen(window, 'resize', place),
  ];
  let closed = false;
  function close() { if (closed) return; closed = true; offs.forEach((f) => f()); el.remove(); onClose?.(); }
  close.el = el; close.reposition = place;
  return close;
}

/** menu(anchor, [{ label, icon?, checked?, kbd?, onSelect, divider? }], opts) -> close() */
export function menu(anchor, items, opts = {}) {
  let close;
  const list = h('div.menu', { role: 'menu' }, items.map((it) => it.divider ? h('div.menu-sep', { role: 'separator' })
    : it.heading ? h('div.menu-heading', it.heading)
    : h('button.menu-item', {
      type: 'button', role: it.checked != null ? 'menuitemradio' : 'menuitem', attrs: { 'aria-checked': it.checked == null ? null : String(!!it.checked) },
      on: { click: () => { close(); it.onSelect?.(); } },
    }, h('span.menu-check', it.checked ? icon('chevronRight', 12) : null), it.icon ? icon(it.icon, 14) : null, h('span.menu-label', it.label), it.kbd ? h('kbd', it.kbd) : null)));
  list.addEventListener('keydown', (e) => {
    const btns = [...list.querySelectorAll('.menu-item')];
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length]?.focus(); }
  });
  close = popover(anchor, list, opts);
  return close;
}

// ---------------------------------------------------------------- states
/** emptyState({ icon, title, body, actions: [Node] , compact }) */
export function emptyState({ icon: ic = 'info', title, body, actions, compact = false } = {}) {
  return h('div.state', { class: compact ? 'state-compact' : '' },
    h('div.state-icon', icon(ic, compact ? 20 : 28)), title ? h('div.state-title', title) : null,
    body ? h('div.state-body', body) : null, actions ? h('div.state-actions', actions) : null);
}

/** errorState(error, { title, retry, details = true }) */
export function errorState(error, { title = 'Something went wrong', retry, details = true } = {}) {
  const msg = error?.message || String(error);
  return h('div.state.state-error', { role: 'alert' },
    h('div.state-icon', icon('alert', 28)), h('div.state-title', title), h('div.state-body', msg),
    details && error?.stack ? h('details.state-details', h('summary', 'Details'), h('pre', error.stack)) : null,
    retry ? h('div.state-actions', button({ label: 'Retry', variant: 'subtle', onClick: retry })) : null);
}

/** skeleton({ kind: 'text'|'grid'|'block'|'stage', lines = 3, count = 12 }) */
export function skeleton({ kind = 'text', lines = 3, count = 12 } = {}) {
  if (kind === 'grid') return h('div.skel-grid', Array.from({ length: count }, () => h('div.skel-card', h('div.skel.skel-thumb'), h('div.skel.skel-line', { style: 'width:70%' }), h('div.skel.skel-line', { style: 'width:40%' }))));
  if (kind === 'block' || kind === 'stage') return h('div.skel.skel-block', { class: kind === 'stage' ? 'skel-stage' : '' });
  return h('div.skel-text', Array.from({ length: lines }, (_, i) => h('div.skel.skel-line', { style: `width:${[92, 78, 85, 60, 70][i % 5]}%` })));
}

export const spinner = (size = 16) => h('span.spinner', { style: `--size:${size}px`, role: 'progressbar', 'aria-label': 'Loading' });

// ---------------------------------------------------------------- split pane
/**
 * createSplit(container, { side: 'end'|'start', size = 320, min = 200, max = 640, storageKey, collapsed = false,
 *                          onChange(size, collapsed) })
 *                          autoCollapseBelow: px — hide the side pane while the split is narrower than this }
 * -> { main, side, setCollapsed(bool), toggle(), collapsed, el }
 * The side pane is resizable by dragging the gutter (or ←/→ when the gutter is focused).
 */
export function createSplit(container, { side = 'end', size = 320, min = 200, max = 640, storageKey, collapsed = false, onChange, autoCollapseBelow = 0 } = {}) {
  const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(`nitro-viewer:${storageKey}.${k}`)); return v ?? d; } catch { return d; } };
  const write = (k, v) => { if (storageKey) try { localStorage.setItem(`nitro-viewer:${storageKey}.${k}`, JSON.stringify(v)); } catch { /* */ } };
  if (storageKey) { size = read('size', size); collapsed = read('collapsed', collapsed); }
  const main = h('div.split-main');
  const pane = h('div.split-side');
  const gutter = h('div.split-gutter', { role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': 'Resize panel' });
  const el = h('div.split', { class: `split-${side}` }, side === 'end' ? [main, gutter, pane] : [pane, gutter, main]);
  container.append(el);
  const apply = () => { el.style.setProperty('--side', `${size}px`); el.classList.toggle('collapsed', collapsed); gutter.setAttribute('aria-valuenow', String(size)); };
  apply();
  gutter.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); gutter.setPointerCapture(e.pointerId);
    const x0 = e.clientX, s0 = size;
    el.classList.add('resizing');
    const move = (ev) => { const d = ev.clientX - x0; size = clamp(side === 'end' ? s0 - d : s0 + d, min, max); apply(); };
    const up = () => { gutter.removeEventListener('pointermove', move); el.classList.remove('resizing'); write('size', size); onChange?.(size, collapsed); };
    gutter.addEventListener('pointermove', move);
    gutter.addEventListener('pointerup', up, { once: true });
    gutter.addEventListener('pointercancel', up, { once: true });
  });
  gutter.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowLeft' ? 16 : e.key === 'ArrowRight' ? -16 : 0;
    if (!d) return;
    e.preventDefault(); size = clamp(size + (side === 'end' ? d : -d), min, max); apply(); write('size', size);
  });
  gutter.addEventListener('dblclick', () => api.toggle());
  // Narrow containers hide the side pane without touching the persisted preference.
  if (autoCollapseBelow) {
    const ro = new ResizeObserver(([e]) => el.classList.toggle('auto-collapsed', e.contentRect.width < autoCollapseBelow));
    ro.observe(el);
  }
  const api = {
    el, main, side: pane,
    get collapsed() { return collapsed; },
    setCollapsed(v) { collapsed = !!v; apply(); write('collapsed', collapsed); onChange?.(size, collapsed); },
    toggle() { api.setCollapsed(!collapsed); },
  };
  return api;
}
