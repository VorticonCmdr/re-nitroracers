// Pixel-perfect zoom/pan stage for indexed-colour (and RGBA) art.
import { h, clamp, onResize, onThemeChange, download, hex } from './dom.js';
import { button, menu } from './controls.js';

export const ZOOM_STEPS = [1 / 8, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64];
export const BACKGROUNDS = [
  { id: 'checker', label: 'Checkerboard' },
  { id: '#000000', label: 'Black' },
  { id: '#16181c', label: 'Graphite' },
  { id: '#808080', label: 'Grey' },
  { id: '#ffffff', label: 'White' },
  { id: '#ff00ff', label: 'Magenta' },
];

/** Build a 256-entry Uint32 RGBA lookup from a 768-byte RGB palette (little-endian ABGR). */
export function paletteLut(palette, transparentIndex = null) {
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const r = palette?.[i * 3] ?? 0, g = palette?.[i * 3 + 1] ?? 0, b = palette?.[i * 3 + 2] ?? 0;
    lut[i] = (i === transparentIndex ? 0 : 0xff000000) | (b << 16) | (g << 8) | r;
  }
  return lut;
}

/** indices + palette -> ImageData (fast path via Uint32 LUT). */
export function indexedToImageData(indices, width, height, palette, transparentIndex = null) {
  const img = new ImageData(width, height);
  const out = new Uint32Array(img.data.buffer);
  const lut = paletteLut(palette, transparentIndex);
  const n = Math.min(indices.length, width * height);
  for (let i = 0; i < n; i++) out[i] = lut[indices[i]];
  return img;
}

/**
 * createStage(container, {
 *   background = settings 'stage.bg' or 'checker',  grid = 'auto' (shown at ≥ 8 device px per pixel) | true | false,
 *   toolbar = true, readout = true, exportName = 'image', minZoom = 1/8, maxZoom = 64,
 *   initialZoom = 'fit',
 *   onHover(info|null)  info = { x, y, index?, rgb: [r,g,b], a }
 *   onClick(info, event)
 *   settings            (optional ctx.settings to persist background/grid choice)
 *   arrowKeys           true (default): ←↑→↓ pan while the stage is focused; false: arrows are not handled
 *                       by the stage and reach the viewer's ctx.keys bindings (use when arrows step frames)
 * }) -> Stage
 *
 * Stage:
 *   setImage(img, { keepView = false })   img = { width, height, indices?: Uint8Array, palette?: Uint8Array(768),
 *                                            rgba?: Uint8ClampedArray, transparentIndex?: number|null }
 *                                          | HTMLCanvasElement | ImageBitmap | ImageData
 *   setPalette(palette)                   re-render indices with a new palette (colour cycling, remaps)
 *   setTransparentIndex(i|null)
 *   highlightIndex(i|null)                dim everything except pixels of palette index i
 *   zoomTo('fit' | number, { x, y } anchor in screen px)   zoomIn() zoomOut() fit()
 *   panTo(imageX, imageY)                 centre the view on an image coordinate
 *   setBackground(id)  setGrid(mode)
 *   addOverlay(fn(ctx2d, view)) -> remove   draw vector overlays; ctx2d is in CSS px; use view.toScreen(x,y)
 *   redraw()                              request a repaint (e.g. after overlay data changed)
 *   view -> { zoom, ox, oy, width, height, dpr, toScreen(x,y), toImage(sx,sy) }
 *   exportView() / exportImage()          download PNG of the visible view (at current zoom) / full image at 1×
 *   toolbarEl                             append your own controls (buttons) to the stage toolbar
 *   el, canvas, dispose()
 */
export function createStage(container, opts = {}) {
  const o = { grid: 'auto', toolbar: true, readout: true, exportName: 'image', minZoom: 1 / 8, maxZoom: 64, initialZoom: 'fit', ...opts };
  const settings = o.settings;
  let bg = o.background || settings?.get('stage.bg', 'checker') || 'checker';
  let gridMode = settings?.get('stage.grid', o.grid) ?? o.grid;

  const canvas = h('canvas.stage-canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const readout = h('div.stage-readout', { 'aria-live': 'off' });
  const toolbarEl = h('div.stage-toolbar');
  const zoomLabel = h('button.stage-zoom', { type: 'button', attrs: { 'data-tip': 'Zoom presets', 'aria-label': 'Zoom presets' } }, '100%');
  const el = h('div.stage', { tabindex: '0', role: 'img', 'aria-label': 'Image canvas — drag to pan, wheel or +/- to zoom, 0 to fit' }, canvas, o.readout ? readout : null, o.toolbar ? toolbarEl : null);
  container.append(el);

  let W = 0, H = 0, dpr = window.devicePixelRatio || 1;
  let img = null;          // normalized { width, height, indices?, palette?, transparentIndex? }
  let src = null;          // offscreen canvas at 1x
  let hlCanvas = null, hlIndex = null;
  let zoom = 1, ox = 0, oy = 0, fitMode = true, raf = 0;
  const overlays = new Set();
  let checker = null;
  let hover = null;

  // ---------------- image
  function rebuildSource() {
    if (!img) { src = null; return; }
    if (!src || src.width !== img.width || src.height !== img.height) { src = document.createElement('canvas'); src.width = img.width; src.height = img.height; }
    const sctx = src.getContext('2d');
    if (img.indices) sctx.putImageData(indexedToImageData(img.indices, img.width, img.height, img.palette, img.transparentIndex ?? null), 0, 0);
    else if (img.rgba) sctx.putImageData(new ImageData(new Uint8ClampedArray(img.rgba.buffer, img.rgba.byteOffset, img.width * img.height * 4), img.width, img.height), 0, 0);
    else if (img.drawable) { sctx.clearRect(0, 0, img.width, img.height); sctx.drawImage(img.drawable, 0, 0); }
    if (img.drawable && !img.indices && !img.rgba) img.rgbaCache = null;
    rebuildHighlight();
  }
  function rebuildHighlight() {
    hlCanvas = null;
    if (hlIndex == null || !img?.indices) return;
    const d = indexedToImageData(img.indices, img.width, img.height, img.palette, null);
    const u = new Uint32Array(d.data.buffer);
    for (let i = 0; i < u.length; i++) if (img.indices[i] !== hlIndex) u[i] = 0;
    hlCanvas = document.createElement('canvas'); hlCanvas.width = img.width; hlCanvas.height = img.height;
    hlCanvas.getContext('2d').putImageData(d, 0, 0);
  }
  function normalize(x) {
    if (!x) return null;
    if (x instanceof ImageData) return { width: x.width, height: x.height, rgba: x.data };
    if (typeof HTMLCanvasElement !== 'undefined' && (x instanceof HTMLCanvasElement || (typeof ImageBitmap !== 'undefined' && x instanceof ImageBitmap) || (typeof OffscreenCanvas !== 'undefined' && x instanceof OffscreenCanvas) || x instanceof HTMLImageElement)) {
      return { width: x.width || x.naturalWidth, height: x.height || x.naturalHeight, drawable: x };
    }
    return { ...x };
  }
  function pixelInfo(x, y) {
    if (!img || x < 0 || y < 0 || x >= img.width || y >= img.height) return null;
    const i = y * img.width + x;
    if (img.indices) {
      const idx = img.indices[i], p = img.palette;
      return { x, y, index: idx, rgb: [p?.[idx * 3] ?? 0, p?.[idx * 3 + 1] ?? 0, p?.[idx * 3 + 2] ?? 0], a: idx === img.transparentIndex ? 0 : 255 };
    }
    const d = src.getContext('2d').getImageData(x, y, 1, 1).data;
    return { x, y, rgb: [d[0], d[1], d[2]], a: d[3] };
  }

  // ---------------- view math
  const snap = (v) => Math.round(v * dpr) / dpr;
  const view = {
    get zoom() { return zoom; }, get ox() { return ox; }, get oy() { return oy; }, get width() { return W; }, get height() { return H; }, get dpr() { return dpr; },
    get image() { return img; },
    toScreen: (x, y) => [ox + x * zoom, oy + y * zoom],
    toImage: (sx, sy) => [(sx - ox) / zoom, (sy - oy) / zoom],
  };
  function fitZoom() {
    if (!img) return 1;
    const pad = 24;
    const z = Math.min((W - pad * 2) / img.width, (H - pad * 2) / img.height);
    if (z < 1) return clamp(z, o.minZoom, 1); // downscale smoothly to fill the view; upscales stay integer
    let best = 1;
    for (const s of ZOOM_STEPS) if (s <= z) best = s;
    return clamp(best, o.minZoom, o.maxZoom);
  }
  function center() { if (!img) return; ox = snap((W - img.width * zoom) / 2); oy = snap((H - img.height * zoom) / 2); }
  function zoomTo(z, anchor) {
    if (!img) return;
    if (z === 'fit') { fitMode = true; zoom = fitZoom(); center(); return redraw(); }
    fitMode = false;
    z = clamp(z, o.minZoom, o.maxZoom);
    const ax = anchor?.x ?? W / 2, ay = anchor?.y ?? H / 2;
    const [ix, iy] = view.toImage(ax, ay);
    zoom = z;
    ox = snap(ax - ix * zoom); oy = snap(ay - iy * zoom);
    clampPan();
    redraw();
  }
  function stepZoom(dir, anchor) {
    let i = ZOOM_STEPS.findIndex((s) => s >= zoom - 1e-9);
    if (i < 0) i = ZOOM_STEPS.length - 1;
    if (dir > 0) i = ZOOM_STEPS[i] > zoom + 1e-9 ? i : i + 1; else i = i - 1;
    zoomTo(ZOOM_STEPS[clamp(i, 0, ZOOM_STEPS.length - 1)], anchor);
  }
  function clampPan() {
    if (!img) return;
    const iw = img.width * zoom, ih = img.height * zoom, m = 48;
    ox = iw <= W ? clamp(ox, Math.min(m - iw, 0), Math.max(W - m, W - iw)) : clamp(ox, W - iw - W / 2, W / 2);
    oy = ih <= H ? clamp(oy, Math.min(m - ih, 0), Math.max(H - m, H - ih)) : clamp(oy, H - ih - H / 2, H / 2);
    ox = snap(ox); oy = snap(oy);
  }

  // ---------------- painting
  function checkerPattern() {
    const isLight = document.documentElement.dataset.theme === 'light';
    const key = `${dpr}:${isLight}`;
    if (checker?.key === key) return checker.p;
    const s = Math.round(8 * dpr), c = document.createElement('canvas');
    c.width = c.height = s * 2;
    const g = c.getContext('2d');
    const cs = getComputedStyle(document.documentElement);
    g.fillStyle = cs.getPropertyValue('--checker-a').trim() || '#1a1d21'; g.fillRect(0, 0, s * 2, s * 2);
    g.fillStyle = cs.getPropertyValue('--checker-b').trim() || '#24282d'; g.fillRect(0, 0, s, s); g.fillRect(s, s, s, s);
    checker = { key, p: ctx.createPattern(c, 'repeat') };
    return checker.p;
  }
  function paint() {
    raf = 0;
    if (!W || !H) return;
    const cs = getComputedStyle(el);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = cs.getPropertyValue('--stage-surround').trim() || '#0b0c0e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!img || !src) return;
    const x = Math.round(ox * dpr), y = Math.round(oy * dpr), w = Math.round(img.width * zoom * dpr), hh = Math.round(img.height * zoom * dpr);
    // image backdrop (shows through transparent pixels)
    if (bg === 'checker') { ctx.fillStyle = checkerPattern(); ctx.save(); ctx.translate(x, y); ctx.fillRect(0, 0, w, hh); ctx.restore(); }
    else { ctx.fillStyle = bg; ctx.fillRect(x, y, w, hh); }
    ctx.imageSmoothingEnabled = zoom < 1;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, x, y, w, hh);
    if (hlCanvas) {
      ctx.fillStyle = 'rgba(8,9,11,0.78)'; ctx.fillRect(x, y, w, hh);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(hlCanvas, x, y, w, hh);
    }
    // pixel grid
    const px = zoom * dpr;
    if ((gridMode === true || (gridMode === 'auto' && px >= 8)) && zoom >= 2) {
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, hh); ctx.clip();
      ctx.strokeStyle = px >= 16 ? 'rgba(255,255,255,0.11)' : 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const ix0 = Math.max(0, Math.floor(-ox / zoom)), ix1 = Math.min(img.width, Math.ceil((W - ox) / zoom));
      const iy0 = Math.max(0, Math.floor(-oy / zoom)), iy1 = Math.min(img.height, Math.ceil((H - oy) / zoom));
      for (let i = ix0; i <= ix1; i++) { const sx = Math.round((ox + i * zoom) * dpr) + 0.5; ctx.moveTo(sx, Math.max(y, 0)); ctx.lineTo(sx, Math.min(y + hh, canvas.height)); }
      for (let j = iy0; j <= iy1; j++) { const sy = Math.round((oy + j * zoom) * dpr) + 0.5; ctx.moveTo(Math.max(x, 0), sy); ctx.lineTo(Math.min(x + w, canvas.width), sy); }
      ctx.stroke();
      ctx.restore();
    }
    // hovered pixel outline
    if (hover && zoom >= 4) {
      const [sx, sy] = view.toScreen(hover.x, hover.y);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = Math.max(1, dpr);
      ctx.strokeRect(Math.round(sx * dpr) + 0.5, Math.round(sy * dpr) + 0.5, Math.round(zoom * dpr) - 1, Math.round(zoom * dpr) - 1);
    }
    if (overlays.size) {
      ctx.save(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = true;
      for (const fn of overlays) { ctx.save(); try { fn(ctx, view); } catch (e) { console.error(e); } ctx.restore(); }
      ctx.restore();
    }
    zoomLabel.textContent = zoom >= 1 ? `${Math.round(zoom * 100)}%` : `${Math.round(zoom * 1000) / 10}%`;
  }
  function redraw() { if (!raf) raf = requestAnimationFrame(paint); }

  // ---------------- readout
  function setReadout(info) {
    if (!o.readout) return;
    if (!img) { readout.textContent = ''; return; }
    if (!info) { readout.replaceChildren(h('span.ro-dim', `${img.width} × ${img.height}${img.indices ? ' · 8-bit indexed' : ''}`)); return; }
    const [r, g, b] = info.rgb;
    const hx = `#${hex(r)}${hex(g)}${hex(b)}`;
    readout.replaceChildren(
      h('span', h('span.ro-k', 'x'), String(info.x), ' ', h('span.ro-k', 'y'), String(info.y)),
      info.index != null ? h('span', h('span.ro-k', 'idx'), String(info.index), h('span.ro-dim', ` 0x${hex(info.index)}`)) : null,
      h('span.ro-swatch', { style: `background:${info.a ? hx : 'transparent'}` }),
      h('span', info.a ? hx : 'transparent'),
      h('span.ro-dim', info.a ? `${r},${g},${b}` : ''));
  }

  // ---------------- interaction
  const pointers = new Map();
  let drag = null, pinch = null, spaceDown = false;
  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.stage-toolbar')) return;
    el.focus({ preventScroll: true });
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    el.setPointerCapture(e.pointerId);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom };
      drag = null;
    } else if (e.button === 0 || e.button === 1) {
      drag = { x: e.clientX, y: e.clientY, ox, oy, moved: false };
    }
  });
  el.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const target = pinch.z * (d / pinch.d);
      let best = ZOOM_STEPS[0]; for (const s of ZOOM_STEPS) if (s <= target * 1.0001) best = s;
      if (best !== zoom) zoomTo(best, { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top });
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved) { fitMode = false; ox = drag.ox + dx; oy = drag.oy + dy; clampPan(); el.classList.add('panning'); redraw(); }
    }
    const [ix, iy] = view.toImage(e.clientX - r.left, e.clientY - r.top);
    const info = pixelInfo(Math.floor(ix), Math.floor(iy));
    if ((info?.x !== hover?.x) || (info?.y !== hover?.y)) {
      hover = info; setReadout(info); o.onHover?.(info); if (zoom >= 4) redraw();
    }
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (drag && !drag.moved && e.type === 'pointerup' && hover) o.onClick?.(hover, e);
    drag = null; el.classList.remove('panning');
  };
  el.addEventListener('pointerup', endPointer);
  el.addEventListener('pointercancel', endPointer);
  el.addEventListener('pointerleave', () => { if (!drag) { hover = null; setReadout(null); o.onHover?.(null); redraw(); } });
  let wheelAcc = 0;
  el.addEventListener('wheel', (e) => {
    if (!img) return;
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const anchor = { x: e.clientX - r.left, y: e.clientY - r.top };
    const mouseWheel = !e.ctrlKey && e.deltaX === 0 && (e.deltaMode !== 0 || Math.abs(e.deltaY) >= 50);
    if (e.ctrlKey || mouseWheel || e.altKey) {
      wheelAcc += e.deltaY * (e.deltaMode === 1 ? 33 : 1);
      const threshold = e.ctrlKey ? 24 : 1;
      if (Math.abs(wheelAcc) >= threshold) { stepZoom(wheelAcc < 0 ? 1 : -1, anchor); wheelAcc = 0; }
    } else {
      fitMode = false; ox -= e.deltaX; oy -= e.deltaY; clampPan(); redraw();
    }
  }, { passive: false });
  el.addEventListener('dblclick', (e) => {
    if (e.target.closest('.stage-toolbar')) return;
    const r = canvas.getBoundingClientRect();
    if (fitMode) zoomTo(Math.max(2, (ZOOM_STEPS.find((s) => s > zoom + 1e-9) || 2) * 2), { x: e.clientX - r.left, y: e.clientY - r.top });
    else zoomTo('fit');
  });
  el.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target !== el) return;
    const k = e.key;
    const pan = 32 * (e.shiftKey ? 4 : 1);
    if (k === '+' || k === '=') stepZoom(1);
    else if (k === '-' || k === '_') stepZoom(-1);
    else if (k === '0') zoomTo('fit');
    else if (k >= '1' && k <= '8' && !e.shiftKey) zoomTo(Number(k));
    else if (k.startsWith('Arrow') && o.arrowKeys === false) return; // leave arrows to the viewer's ctx.keys (frame stepping)
    else if (k === 'ArrowLeft') { ox += pan; fitMode = false; clampPan(); redraw(); }
    else if (k === 'ArrowRight') { ox -= pan; fitMode = false; clampPan(); redraw(); }
    else if (k === 'ArrowUp') { oy += pan; fitMode = false; clampPan(); redraw(); }
    else if (k === 'ArrowDown') { oy -= pan; fitMode = false; clampPan(); redraw(); }
    else if (k === 'G') api.setGrid(gridMode === 'auto' ? false : 'auto');
    else if (k === 'b') { const i = BACKGROUNDS.findIndex((x) => x.id === bg); api.setBackground(BACKGROUNDS[(i + 1) % BACKGROUNDS.length].id); }
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  void spaceDown;

  const offTheme = onThemeChange(() => redraw());
  const offResize = onResize(el, (w, hh) => {
    W = Math.floor(w); H = Math.floor(hh); dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    if (fitMode) { zoom = fitZoom(); center(); } else clampPan();
    paint();
  });

  // ---------------- toolbar
  const gridBtn = button({ icon: 'pixelGrid', title: 'Pixel grid (G)', size: 'sm', pressed: gridMode !== false, onClick: () => api.setGrid(gridMode === false ? 'auto' : false) });
  const bgBtn = button({ icon: 'checker', title: 'Background (B)', size: 'sm', onClick: () => menu(bgBtn, BACKGROUNDS.map((b) => ({ label: b.label, checked: b.id === bg, onSelect: () => api.setBackground(b.id) })), { placement: 'bottom-end' }) });
  zoomLabel.addEventListener('click', () => menu(zoomLabel, [
    { label: 'Fit', kbd: '0', checked: fitMode, onSelect: () => zoomTo('fit') },
    { divider: true },
    ...[1, 2, 3, 4, 6, 8, 16, 32].map((z) => ({ label: `${z * 100}%`, kbd: z <= 8 ? String(z) : undefined, checked: !fitMode && zoom === z, onSelect: () => zoomTo(z) })),
  ], { placement: 'bottom-end' }));
  if (o.toolbar) {
    toolbarEl.append(
      h('div.stage-tools-extra'),
      button({ icon: 'zoomOut', title: 'Zoom out (−)', size: 'sm', onClick: () => stepZoom(-1) }),
      zoomLabel,
      button({ icon: 'zoomIn', title: 'Zoom in (+)', size: 'sm', onClick: () => stepZoom(1) }),
      button({ icon: 'fit', title: 'Fit (0)', size: 'sm', onClick: () => zoomTo('fit') }),
      h('span.tb-sep'),
      gridBtn, bgBtn,
      button({ icon: 'download', title: 'Export PNG of the view (⇧-click: full image at 1×)', size: 'sm', onClick: (e) => (e.shiftKey ? api.exportImage() : api.exportView()) }),
    );
  }

  const api = {
    el, canvas, view, toolbarEl: toolbarEl.querySelector('.stage-tools-extra') || toolbarEl,
    setImage(x, { keepView = false } = {}) {
      const prevW = img?.width, prevH = img?.height;
      img = normalize(x);
      rebuildSource();
      if (!keepView || prevW !== img?.width || prevH !== img?.height) {
        if (o.initialZoom === 'fit' || !keepView) { fitMode = o.initialZoom === 'fit'; zoom = fitMode ? fitZoom() : o.initialZoom; center(); }
      }
      setReadout(hover && img ? pixelInfo(hover.x, hover.y) : null);
      redraw();
    },
    setPalette(p) { if (!img) return; img.palette = p; rebuildSource(); redraw(); },
    setTransparentIndex(i) { if (!img) return; img.transparentIndex = i; rebuildSource(); redraw(); },
    highlightIndex(i) { hlIndex = i ?? null; rebuildHighlight(); redraw(); },
    zoomTo, zoomIn: () => stepZoom(1), zoomOut: () => stepZoom(-1), fit: () => zoomTo('fit'),
    panTo(x, y) { fitMode = false; ox = snap(W / 2 - x * zoom); oy = snap(H / 2 - y * zoom); clampPan(); redraw(); },
    setBackground(id) { bg = id; settings?.set('stage.bg', id); redraw(); },
    setGrid(mode) { gridMode = mode; gridBtn.setPressed(mode !== false); settings?.set('stage.grid', mode); redraw(); },
    addOverlay(fn) { overlays.add(fn); redraw(); return () => { overlays.delete(fn); redraw(); }; },
    redraw,
    pixelAt: pixelInfo,
    exportImage(name = o.exportName) { if (src) download(src, `${name}.png`); },
    exportView(name = o.exportName) {
      if (!src) return;
      const z = Math.max(1, zoom);
      const x0 = Math.max(0, Math.floor(-ox / zoom)), y0 = Math.max(0, Math.floor(-oy / zoom));
      const x1 = Math.min(img.width, Math.ceil((W - ox) / zoom)), y1 = Math.min(img.height, Math.ceil((H - oy) / zoom));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((x1 - x0) * z)); c.height = Math.max(1, Math.round((y1 - y0) * z));
      const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
      g.drawImage(src, x0, y0, x1 - x0, y1 - y0, 0, 0, c.width, c.height);
      download(c, `${name}${zoom !== 1 ? `@${z}x` : ''}.png`);
    },
    get source() { return src; },
    dispose() { cancelAnimationFrame(raf); offResize(); offTheme(); el.remove(); },
  };
  return api;
}
