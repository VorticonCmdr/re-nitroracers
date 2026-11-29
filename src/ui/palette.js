// 256-swatch palette grid (16×16) with hover/selection, usage counts and keyboard navigation.
import { h, hex, onResize } from './dom.js';

/**
 * createPaletteGrid(container, {
 *   palette: Uint8Array(768),  used?: Uint32Array(256) pixel counts (unused swatches are hatched),
 *   transparentIndex?, columns = 16,
 *   onHover(index|null), onSelect(index|null)   (clicking the selected swatch again deselects)
 * }) -> { el, setPalette(palette, { used, transparentIndex }), select(i|null), selected, dispose() }
 */
export function createPaletteGrid(container, opts = {}) {
  const cols = opts.columns || 16;
  let pal = opts.palette || new Uint8Array(768), used = opts.used || null, tIdx = opts.transparentIndex ?? null;
  let selected = null, hoverI = null, W = 0;
  const canvas = h('canvas.pal-canvas');
  const info = h('div.pal-info');
  const el = h('div.palette', { tabindex: '0', role: 'listbox', 'aria-label': 'Palette, 256 colours' }, canvas, info);
  container.append(el);
  const g = canvas.getContext('2d');

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const cell = Math.max(8, Math.floor(W / cols)), rows = Math.ceil(256 / cols);
    const w = cell * cols, hh = cell * rows;
    canvas.width = w * dpr; canvas.height = hh * dpr; canvas.style.width = `${w}px`; canvas.style.height = `${hh}px`;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hh);
    for (let i = 0; i < 256; i++) {
      const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
      g.fillStyle = `rgb(${pal[i * 3] ?? 0},${pal[i * 3 + 1] ?? 0},${pal[i * 3 + 2] ?? 0})`;
      g.fillRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
      if (used && !used[i]) { g.fillStyle = 'rgba(11,12,14,0.62)'; g.fillRect(x + 0.5, y + 0.5, cell - 1, cell - 1); }
      if (i === tIdx) { g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x + 2, y + cell - 2); g.lineTo(x + cell - 2, y + 2); g.stroke(); }
    }
    for (const [i, color, lw] of [[hoverI, 'rgba(255,255,255,0.85)', 1], [selected, getComputedStyle(el).getPropertyValue('--accent').trim() || '#ff6b2c', 2]]) {
      if (i == null) continue;
      const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
      g.strokeStyle = '#000'; g.lineWidth = lw + 2; g.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
      g.strokeStyle = color; g.lineWidth = lw; g.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
    }
    canvas._cell = cell;
    showInfo(hoverI ?? selected);
  }
  function showInfo(i) {
    if (i == null) { info.replaceChildren(h('span.pal-dim', used ? `${used.reduce((a, c) => a + (c ? 1 : 0), 0)} of 256 colours used` : '256 colours'), h('span.pal-dim', 'hover a swatch')); return; }
    const r = pal[i * 3] ?? 0, gg = pal[i * 3 + 1] ?? 0, b = pal[i * 3 + 2] ?? 0;
    info.replaceChildren(
      h('span.pal-swatch', { style: `background:rgb(${r},${gg},${b})` }),
      h('span.mono', `#${i}`), h('span.mono.pal-dim', `0x${hex(i)}`),
      h('span.mono', `#${hex(r)}${hex(gg)}${hex(b)}`),
      used ? h('span.pal-dim', `${used[i].toLocaleString('en-US')} px`) : null,
      i === tIdx ? h('span.pal-dim', 'transparent') : null);
  }
  const idxAt = (e) => {
    const r = canvas.getBoundingClientRect(), cell = canvas._cell || 16;
    const c = Math.floor((e.clientX - r.left) / cell), rr = Math.floor((e.clientY - r.top) / cell);
    if (c < 0 || c >= cols || rr < 0) return null;
    const i = rr * cols + c;
    return i < 256 ? i : null;
  };
  canvas.addEventListener('pointermove', (e) => { const i = idxAt(e); if (i !== hoverI) { hoverI = i; opts.onHover?.(i); draw(); } });
  canvas.addEventListener('pointerleave', () => { hoverI = null; opts.onHover?.(null); draw(); });
  canvas.addEventListener('click', (e) => { const i = idxAt(e); api.select(i === selected ? null : i, true); });
  el.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    if (d) { e.preventDefault(); e.stopPropagation(); api.select(Math.min(255, Math.max(0, (selected ?? -d) + d)), true); }
    else if (e.key === 'Escape' && selected != null) { e.stopPropagation(); api.select(null, true); }
  });
  const off = onResize(el, (w) => { W = Math.floor(w); draw(); });
  const api = {
    el,
    get selected() { return selected; },
    setPalette(p, { used: u = used, transparentIndex = tIdx } = {}) { pal = p || pal; used = u; tIdx = transparentIndex; draw(); },
    select(i, fire = false) { selected = i ?? null; draw(); if (fire) opts.onSelect?.(selected); },
    dispose() { off(); el.remove(); },
  };
  return api;
}
