// Tiny DOM helpers shared by the shell and all viewers. No framework.

/**
 * Hyperscript: h('div.card#id', { class, style, dataset, on: {click}, attrs, ...props }, ...children)
 * - tag may carry `.class` and `#id` suffixes
 * - props starting with "on" + function (onclick) are set as properties; `on: {event: fn}` uses addEventListener
 * - `style` may be a string or an object; `dataset` an object; `attrs` sets raw attributes (aria-*, role…)
 * - children: strings, numbers, Nodes, arrays, null/false (skipped)
 */
export function h(tag, props, ...children) {
  if (props == null || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) {
    if (props != null && props !== false) children.unshift(props);
    props = {};
  }
  const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(tag);
  const el = document.createElement(m?.[1] || 'div');
  if (m?.[2]) for (const part of m[2].match(/[.#][\w-]+/g)) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class' || k === 'className') { for (const c of String(v).split(/\s+/)) if (c) el.classList.add(c); }
    else if (k === 'style') { if (typeof v === 'string') el.style.cssText += v; else for (const [sk, sv] of Object.entries(v)) { if (sv == null) continue; if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; } }
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'attrs') for (const [ak, av] of Object.entries(v)) { if (av != null && av !== false) el.setAttribute(ak, av === true ? '' : av); }
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k.startsWith('aria-') || k === 'role' || k === 'tabindex' || k === 'for' || k === 'href' && el.tagName !== 'A') el.setAttribute(k, v === true ? '' : v);
    else if (k === 'html') el.innerHTML = v;
    else el[k] = v;
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === true) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Remove all children and append new ones. */
export function replace(el, ...children) { el.replaceChildren(); return append(el, children); }

/** SVG helper (same signature as h, attributes set verbatim). */
export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const c of children.flat(Infinity)) if (c != null) el.append(c);
  return el;
}

/** addEventListener that returns its own remover. */
export function listen(target, type, fn, opts) {
  target.addEventListener(type, fn, opts);
  return () => target.removeEventListener(type, fn, opts);
}

/** Collect disposers; call the returned function once to run them all (LIFO). */
export function disposer() {
  const fns = [];
  const dispose = () => { while (fns.length) { try { fns.pop()(); } catch (e) { console.error(e); } } };
  dispose.add = (fn) => { if (typeof fn === 'function') fns.push(fn); return fn; };
  return dispose;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function formatBytes(n) {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n < 10 ? n.toFixed(2) : n < 100 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}

export const formatInt = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));

export function formatTime(sec, { ms = false } = {}) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  const base = `${m}:${String(s).padStart(2, '0')}`;
  return ms ? `${base}.${String(Math.floor((sec % 1) * 10))}` : base;
}

export const hex = (n, w = 2) => Number(n).toString(16).toUpperCase().padStart(w, '0');

export const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Download a Blob/canvas under a file name. */
export async function download(blobOrCanvas, name) {
  const blob = blobOrCanvas instanceof Blob ? blobOrCanvas
    : await new Promise((res) => blobOrCanvas.toBlob(res, 'image/png'));
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Copy text to the clipboard, returning success. */
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/** Observe element size; returns disconnect function. */
export function onResize(el, fn) {
  const ro = new ResizeObserver((entries) => { const r = entries[0].contentRect; fn(r.width, r.height); });
  ro.observe(el);
  return () => ro.disconnect();
}

/**
 * Call fn(theme) whenever <html data-theme> changes (light/dark). Canvases that read CSS colours at draw
 * time use it to repaint. Returns off().
 */
export function onThemeChange(fn) {
  const mo = new MutationObserver(() => fn(document.documentElement.dataset.theme));
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => mo.disconnect();
}

/** A canvas that tracks devicePixelRatio. Returns { canvas, ctx, resize(w,h) -> dpr }. */
export function hiDpiCanvas(cls = '') {
  const canvas = h('canvas', { class: cls });
  const ctx = canvas.getContext('2d');
  return {
    canvas, ctx,
    resize(w, hgt) {
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round(hgt * dpr));
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      canvas.style.width = `${w}px`; canvas.style.height = `${hgt}px`;
      return dpr;
    },
  };
}

// Element.replaceChildren() stringifies null/false ("null"). The whole UI passes conditional children,
// so make it skip them (and flatten arrays) the same way h() does. Installed once, idempotent.
if (typeof Element !== 'undefined' && !Element.prototype.replaceChildren.__nitroSafe) {
  const native = Element.prototype.replaceChildren;
  const safe = function (...nodes) { return native.apply(this, nodes.flat(Infinity).filter((n) => n != null && n !== false && n !== true)); };
  safe.__nitroSafe = true;
  Element.prototype.replaceChildren = safe;
  const nativeAppend = Element.prototype.append;
  const safeAppend = function (...nodes) { return nativeAppend.apply(this, nodes.filter((n) => n != null && n !== false && n !== true)); };
  safeAppend.__nitroSafe = true;
  Element.prototype.append = safeAppend;
}
