// Picture tab: pixel stage + structured palette, mask legend / blend, comparison, sequence strip.
import { loadPicture, loadPalette, loadTiny, indexedCanvas, maskLut, paletteLut32 } from './decode.js';
import { kindOf, trackNo, trackPaths, titleOf, maskClass, MASK_CLASSES, TRACK_BANDS, SEQUENCES, pad2 } from './meta.js';
import { pictureSections, openChunkTab } from './inspect.js';
import { comparePartner, COMPARE_WITH } from './index.js';

const BAND_COLOR = { scenery: 'var(--green)', runtime: 'var(--yellow)', cars: 'var(--accent)', shade: 'var(--violet)' };
const MASK_PALETTE = (() => { const p = new Uint8Array(768); for (let v = 0; v < 256; v++) p.set(maskClass(v).rgb, v * 3); return p; })();
const strips = { playing: null }; // slideshow state survives navigation between assets

const isMaskAsset = (a) => a?.dir === 'MASKS';

export async function renderPicture(container, asset, ctx) {
  const { h, icon, createStage, createPaletteGrid, createSplit, createSegmented, button, menu, hex, download, onResize } = ctx.ui;
  const [pic, gd] = await Promise.all([loadPicture(asset, ctx), ctx.gamedata()]);
  if (ctx.disposed) return undefined;
  const kind = kindOf(asset), n = trackNo(asset);
  const W = pic.width, H = pic.height;
  const cleanups = [];
  const isMask = kind === 'mask';
  const basePalette = isMask ? MASK_PALETTE : pic.palette;
  const S = (k, d) => ctx.settings.get(`picture.${k}`, d);
  const setS = (k, v) => ctx.settings.set(`picture.${k}`, v);

  // ------------------------------------------------------------------ layout
  const root = h('div.pic', { dataset: { kind } });
  container.append(root);
  const split = createSplit(root, { side: 'end', size: 296, min: 248, max: 440, storageKey: 'picture.side', autoCollapseBelow: 640 });
  const paneA = h('section.pic-pane'), paneB = h('section.pic-pane.pic-pane-b');
  const headA = h('header.pic-pane-head'), headB = h('header.pic-pane-head');
  const hostA = h('div.pic-stage'), hostB = h('div.pic-stage');
  paneA.append(headA, hostA); paneB.append(headB, hostB);
  const panes = h('div.pic-panes', paneA);
  const hud = h('div.pic-hud', { hidden: true });
  const main = h('div.pic-main', panes, hud);
  split.main.append(main);
  const side = h('div.pic-side');
  split.side.append(side);

  // ------------------------------------------------------------------ state
  let locked = null, swatchHover = null, band = null, bandPreview = null, maskSel = null;
  const modes = kind === 'mask' ? ['image', 'blend', 'compare'] : kind === 'track' ? ['image', 'blend', 'compare'] : ['image', 'compare'];
  let mode = modes.includes(S(`mode.${kind}`, 'image')) ? S(`mode.${kind}`, 'image') : 'image';
  let opacity = Number(S('maskOpacity', 0.7));
  let cmpStyle = S('compareStyle', 'side');
  let partnerPath = comparePartner(asset) || (kind === 'picture' ? 'PICTURES/MAIN.LB_' : null);
  let wipe = 0.5;
  let partner = null;           // { asset, pic, canvas }
  let maskPic = null, trackPic = null, overlayCanvas = null;
  let stageB = null;

  // ------------------------------------------------------------------ stage
  const stage = createStage(hostA, {
    settings: ctx.settings, exportName: asset.base,
    onHover: (info) => onImageHover(info),
    onClick: (info) => {
      if (mode === 'compare') return;
      if (mode === 'blend') { const mp = maskPixels(); if (mp) toggleMaskSel(maskClass(mp[info.y * W + info.x]).id); return; }
      if (isMask) toggleMaskSel(maskClass(info.index).id); else selectIndex(locked === info.index ? null : info.index);
    },
  });
  cleanups.push(() => stage.dispose());

  function showBase() {
    if (mode === 'blend') {
      const t = isMask ? trackPic : pic;
      stage.setImage({ width: W, height: H, indices: t.pixels, palette: t.palette }, { keepView: true });
    } else {
      stage.setImage({ width: W, height: H, indices: pic.pixels, palette: basePalette }, { keepView: true });
    }
    applyHighlight();
  }

  // Highlights are drawn as an overlay (veil + the matching pixels), so the stage keeps the true
  // palette and its readout stays honest. Sparse matches get finder boxes so single pixels are visible.
  let hl = null; // { canvas, cells: [[x, y]], cell }
  function buildHighlight(keep) {
    if (!keep) { hl = null; stage.redraw(); return; }
    const pal = basePalette, alpha = new Uint8Array(256);
    for (let i = 0; i < 256; i++) alpha[i] = keep(i) ? 255 : 0;
    const px = pic.pixels;
    const canvas = indexedCanvas(px, W, H, pal, paletteLut32(pal, alpha));
    const CELL = 16, cw = Math.ceil(W / CELL), occ = new Uint8Array(cw * Math.ceil(H / CELL));
    let count = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (alpha[px[y * W + x]]) { occ[(y >> 4) * cw + (x >> 4)] = 1; count++; }
    // connected groups of occupied cells → one finder box each (only when the match is sparse)
    const ch = occ.length / cw, boxes = [];
    for (let i = 0; i < occ.length; i++) {
      if (occ[i] !== 1) continue;
      let x0 = i % cw, x1 = x0, y0 = Math.floor(i / cw), y1 = y0;
      const stack = [i]; occ[i] = 2;
      while (stack.length) {
        const j = stack.pop(), jx = j % cw, jy = Math.floor(j / cw);
        x0 = Math.min(x0, jx); x1 = Math.max(x1, jx); y0 = Math.min(y0, jy); y1 = Math.max(y1, jy);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = jx + dx, ny = jy + dy;
          if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
          const k = ny * cw + nx;
          if (occ[k] === 1) { occ[k] = 2; stack.push(k); }
        }
      }
      boxes.push([x0 * CELL, y0 * CELL, (x1 + 1) * CELL, (y1 + 1) * CELL]);
      if (boxes.length > 40) break;
    }
    hl = { canvas, boxes: boxes.length <= 40 && count < W * H * 0.02 ? boxes : null, count };
    stage.redraw();
  }
  function applyHighlight() {
    stage.highlightIndex(null);
    if (mode === 'blend') { hl = null; buildOverlay(); return; }
    if (mode === 'compare') { buildHighlight(null); return; }
    if (isMask) { buildHighlight(maskSel ? (i) => maskClass(i).id === maskSel : null); return; }
    const idx = swatchHover ?? locked;
    if (idx != null) { buildHighlight((i) => i === idx); return; }
    const b = bandPreview || band;
    buildHighlight(b ? (i) => i >= b.lo && i <= b.hi : null);
  }

  // overlay: mask blend (mask over track) or wipe comparison
  stage.addOverlay((g, view) => {
    const [x, y] = view.toScreen(0, 0);
    const w = W * view.zoom, hh = H * view.zoom;
    if (mode === 'blend' && overlayCanvas && opacity > 0) {
      g.imageSmoothingEnabled = view.zoom < 1;
      g.globalAlpha = opacity;
      g.drawImage(overlayCanvas, x, y, w, hh);
      g.globalAlpha = 1;
    }
    if (hl) {
      g.fillStyle = 'rgba(8,9,11,0.8)'; g.fillRect(x, y, w, hh);
      g.imageSmoothingEnabled = view.zoom < 1;
      g.drawImage(hl.canvas, x, y, w, hh);
      if (hl.boxes) {
        g.lineWidth = 1.5; g.strokeStyle = getComputedStyle(stage.el).getPropertyValue('--accent').trim() || '#ff6b2c';
        g.setLineDash([4, 3]);
        for (const [bx0, by0, bx1, by1] of hl.boxes) {
          const [sx0, sy0] = view.toScreen(bx0, by0), [sx1, sy1] = view.toScreen(bx1, by1);
          g.beginPath(); g.roundRect(Math.round(sx0) - 3.5, Math.round(sy0) - 3.5, Math.round(sx1 - sx0) + 7, Math.round(sy1 - sy0) + 7, 4); g.stroke();
        }
        g.setLineDash([]);
      }
    }
    if (mode === 'compare' && cmpStyle === 'wipe' && partner?.canvas) {
      const lx = x + w * wipe;
      g.save();
      g.beginPath(); g.rect(x, y, Math.max(0, lx - x), hh); g.clip();
      g.imageSmoothingEnabled = view.zoom < 1;
      g.drawImage(partner.canvas, x, y, w, hh);
      g.restore();
      // handle
      const top = Math.max(y, 0), bot = Math.min(y + hh, view.height);
      g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(lx - 2, top, 4, bot - top);
      g.fillStyle = '#fff'; g.fillRect(lx - 1, top, 2, bot - top);
      const cy = (top + bot) / 2;
      g.beginPath(); g.arc(lx, cy, 13, 0, Math.PI * 2); g.fillStyle = 'rgba(17,19,22,.9)'; g.fill();
      g.lineWidth = 1.5; g.strokeStyle = '#fff'; g.stroke();
      g.beginPath(); g.moveTo(lx - 4, cy - 4); g.lineTo(lx - 8, cy); g.lineTo(lx - 4, cy + 4); g.moveTo(lx + 4, cy - 4); g.lineTo(lx + 8, cy); g.lineTo(lx + 4, cy + 4); g.stroke();
      g.font = '600 11px ui-sans-serif, system-ui, sans-serif'; g.textBaseline = 'top';
      const lab = (t, tx, align) => { g.textAlign = align; const m = g.measureText(t).width; const bx = align === 'left' ? tx : tx - m; g.fillStyle = 'rgba(11,12,14,.78)'; g.fillRect(bx - 6, top + 8, m + 12, 20); g.fillStyle = '#eceef1'; g.fillText(t, tx, top + 12); };
      if (lx - x > 60) lab(partner.asset.name, lx - 10, 'right');
      if (x + w - lx > 60) lab(asset.name, lx + 10, 'left');
    }
  });

  // wipe handle dragging (capture phase, so the stage does not start a pan)
  let wipeDrag = false;
  const nearWipe = (e) => {
    if (!(mode === 'compare' && cmpStyle === 'wipe' && partner)) return false;
    const r = stage.canvas.getBoundingClientRect();
    const [lx] = stage.view.toScreen(W * wipe, 0);
    return Math.abs(e.clientX - r.left - lx) < 16;
  };
  const setWipeFrom = (e) => { const r = stage.canvas.getBoundingClientRect(); const [ix] = stage.view.toImage(e.clientX - r.left, 0); wipe = Math.min(1, Math.max(0, ix / W)); wipeRange && (wipeRange.value = String(Math.round(wipe * 1000))); stage.redraw(); };
  const onDown = (e) => { if (e.button === 0 && nearWipe(e)) { wipeDrag = true; hostA.setPointerCapture(e.pointerId); e.stopPropagation(); e.preventDefault(); } };
  const onMove = (e) => { if (wipeDrag) { setWipeFrom(e); e.stopPropagation(); } else hostA.classList.toggle('pic-wipe-hot', nearWipe(e)); };
  const onUp = (e) => { if (wipeDrag) { wipeDrag = false; e.stopPropagation(); } };
  hostA.addEventListener('pointerdown', onDown, true);
  hostA.addEventListener('pointermove', onMove, true);
  hostA.addEventListener('pointerup', onUp, true);

  // ------------------------------------------------------------------ mask helpers
  async function ensureBlendSources() {
    const t = trackPaths(n);
    if (isMask && !trackPic) trackPic = await loadPicture(ctx.data.get(t.track), ctx);
    if (!isMask && !maskPic) maskPic = await loadPicture(ctx.data.get(t.mask), ctx);
  }
  const maskPixels = () => (isMask ? pic.pixels : maskPic?.pixels);
  function buildOverlay() {
    const px = maskPixels();
    if (!px) { overlayCanvas = null; stage.redraw(); return; }
    const lut = maskLut((v) => {
      const c = maskClass(v);
      if (!c.blend || (maskSel && c.id !== maskSel)) return [0, 0, 0, 0];
      const [r, g, b, a] = c.blend;
      return [r, g, b, Math.round(a * 255)];
    });
    overlayCanvas = indexedCanvas(px, W, H, null, lut);
    stage.redraw();
  }
  function toggleMaskSel(id) { maskSel = maskSel === id ? null : id; applyHighlight(); renderLegend(); }

  // ------------------------------------------------------------------ hover
  function onImageHover(info) {
    if (!info) { hud.hidden = true; pal?.select(locked); legendHover(null); return; }
    const mp = maskPixels();
    if (mp && (isMask || mode === 'blend')) {
      const v = mp[info.y * W + info.x], c = maskClass(v);
      hud.hidden = false;
      hud.replaceChildren(h('span.pic-hud-chip', { style: `--c: rgb(${c.rgb.join(',')})` }), h('span.mono', `mask ${v}`), h('b', c.label), h('span.dim', `ground: ${c.ground} · upper: ${c.upper}`));
      legendHover(c.id);
    } else hud.hidden = true;
    if (!isMask && mode === 'image' && info.index != null) pal?.select(info.index);
  }

  // ------------------------------------------------------------------ side panel
  let pal = null, legendEl = null, legendHover = () => {};
  const used = pic.used;
  const usedCount = used.reduce((a, c) => a + (c ? 1 : 0), 0);
  function selectIndex(i) {
    locked = i; band = null; swatchHover = null;
    pal?.select(i);
    applyHighlight(); renderBands();
  }

  function renderBands() {
    side.querySelectorAll('[data-band]').forEach((el) => el.setAttribute('aria-pressed', String(band?.lo === Number(el.dataset.band))));
  }

  if (isMask || kind === 'track') {
    legendEl = h('div.pic-legend', { role: 'list' });
    side.append(h('div.pic-legend-box', { class: isMask ? '' : 'track-only' },
      h('div.side-title', isMask ? 'Mask values' : `Mask values · TRACK${pad2(n)}M`),
      legendEl,
      h('p.side-hint', 'Click a value class to isolate it. Values are read per car-sprite pixel by the blitters; see ', h('a.link', { href: `${ctx.docs.route('findings/tracks.md')}?h=masks` }, 'tracks.md §3'), '.')));
  }
  if (isMask) {
    const present = [];
    for (let v = 0; v < 256; v++) if (used[v]) present.push(v);
    side.append(h('div.side-title.pic-gap', `Values present (${present.length})`),
      h('div.pic-values', present.map((v) => h('span.pic-value', { style: `--c: rgb(${maskClass(v).rgb.join(',')})`, attrs: { 'data-tip': `${used[v].toLocaleString('en-US')} px · ${maskClass(v).label}` } }, String(v)))));
  } else {
    side.append(h('div.pic-side-head', h('div.side-title', 'Palette'), h('span.pic-side-meta.mono', `${usedCount} / 256 used`)));
    const palBox = h('div.pic-pal');
    const rowsEl = h('div.pic-pal-rows', { 'aria-hidden': 'true' }, Array.from({ length: 16 }, (_, r) => h('span', hex(r * 16))));
    const gridHost = h('div.pic-pal-grid');
    palBox.append(rowsEl, gridHost);
    if (kind === 'track') {
      const bandsEl = h('div.pic-pal-bands');
      for (const b of TRACK_BANDS) {
        bandsEl.append(h('button.pic-band-bar', {
          type: 'button', dataset: { band: String(b.lo) }, style: { '--lo': b.lo / 16, '--rows': (b.hi - b.lo + 1) / 16, '--c': BAND_COLOR[b.tone] },
          attrs: { 'aria-label': `${b.label} ${b.lo}–${b.hi}`, 'data-tip': `${b.label} ${b.lo}–${b.hi}` },
          on: { click: () => toggleBand(b), mouseenter: () => previewBand(b), mouseleave: () => previewBand(null) },
        }));
      }
      palBox.append(bandsEl);
    }
    side.append(palBox);
    pal = createPaletteGrid(gridHost, {
      palette: pic.palette, used,
      onHover: (i) => { swatchHover = i; applyHighlight(); },
      onSelect: (i) => selectIndex(i),
    });
    cleanups.push(() => pal.dispose());
    const canvasEl = gridHost.querySelector('canvas');
    cleanups.push(onResize(canvasEl, () => palBox.style.setProperty('--cell', `${canvasEl.clientHeight / 16}px`)));
    side.append(h('p.side-hint', 'Hover a swatch to find its pixels, click to pin. Click the image to pin the colour under the cursor. Hatched swatches are unused. Esc clears.'));

    if (kind === 'track') {
      side.append(h('div.side-title.pic-gap', 'Palette structure'));
      const list = h('div.pic-bands');
      for (const b of TRACK_BANDS) {
        let u = 0; for (let i = b.lo; i <= b.hi; i++) if (used[i]) u++;
        list.append(h('button.pic-band', {
          type: 'button', dataset: { band: String(b.lo) }, style: { '--c': BAND_COLOR[b.tone] },
          on: { click: () => toggleBand(b), mouseenter: () => previewBand(b), mouseleave: () => previewBand(null) },
        },
        h('span.pic-band-sw'),
        h('span.pic-band-main', h('span.pic-band-name', b.label, h('span.mono.dim', ` ${b.lo}–${b.hi}`)), h('span.pic-band-desc', b.desc)),
        h('span.pic-band-used.mono', { attrs: { 'data-tip': 'entries used by this picture' } }, `${u}`)));
      }
      side.append(list);
    }
    // palette diff
    side.append(renderPaletteDiff());
  }

  function previewBand(b) { bandPreview = b; applyHighlight(); }
  function toggleBand(b) { band = band?.lo === b.lo ? null : b; locked = null; pal?.select(null); applyHighlight(); renderBands(); }

  function renderLegend() {
    const mu = isMask ? used : maskPic?.used;
    if (!legendEl || !mu) return;
    const total = W * H;
    const counts = Object.fromEntries(MASK_CLASSES.map((c) => [c.id, 0]));
    for (let v = 0; v < 256; v++) if (mu[v]) counts[maskClass(v).id] += mu[v];
    const chip = (c) => (mode === 'blend' ? (c.blend ? `rgba(${c.blend.slice(0, 3).join(',')},${c.blend[3]})` : 'transparent') : `rgb(${c.rgb.join(',')})`);
    legendEl.replaceChildren(...MASK_CLASSES.map((c) => {
      const pct = (counts[c.id] / total) * 100;
      return h('button.pic-legend-row', {
        type: 'button', role: 'listitem', dataset: { cls: c.id }, 'aria-pressed': String(maskSel === c.id), disabled: !counts[c.id] && c.id !== 'clear',
        on: { click: () => toggleMaskSel(c.id) },
      },
      h('span.pic-legend-chip', { style: `--c: ${chip(c)}` }),
      h('span.pic-legend-main',
        h('span.pic-legend-name', c.label, h('span.mono.dim', `  ${c.values}`)),
        h('span.pic-legend-desc', c.desc),
        h('span.pic-legend-beh', h('i', 'ground'), h('span', c.ground), h('i', 'on bridge'), h('span', c.upper))),
      h('span.pic-legend-pct.mono', counts[c.id] ? `${pct < 0.1 ? '<0.1' : pct.toFixed(1)}%` : '—'));
    }));
  }
  if (legendEl) {
    renderLegend();
    legendHover = (id) => legendEl.querySelectorAll('.pic-legend-row').forEach((r) => r.classList.toggle('hot', r.dataset.cls === id));
  }

  function renderPaletteDiff() {
    const box = h('div.pic-diff');
    const all = ctx.data.assets.filter((a) => a.ext === 'LB_' && a.source === 'iso' && !a.cdOnly && a.dir !== 'MASKS' && a.id !== asset.id);
    // Default: something whose palette relationship is informative.
    const defAsset = kind === 'track' ? `TRACKS/TRACK${n === 1 ? '02' : '01'}.LB_` : COMPARE_WITH[asset.base] || null;
    const sel = h('select.select.pic-select', { 'aria-label': 'Compare palette with' },
      h('option', { value: '' }, 'Compare palette with…'),
      ['PICTURES', 'TRACKS'].map((dir) => h('optgroup', { label: dir }, all.filter((a) => a.dir === dir).map((a) => h('option', { value: a.id, selected: a.id === defAsset }, a.name)))));
    const out = h('div.pic-diff-out');
    box.append(h('div.side-title.pic-gap', 'Palette diff'), sel, out);
    const run = async () => {
      out.replaceChildren();
      if (!sel.value) return;
      const other = ctx.data.get(sel.value);
      const op = await loadPalette(other, ctx);
      if (ctx.disposed) return;
      const diff = [];
      for (let i = 0; i < 256; i++) if (op[i * 3] !== pic.palette[i * 3] || op[i * 3 + 1] !== pic.palette[i * 3 + 1] || op[i * 3 + 2] !== pic.palette[i * 3 + 2]) diff.push(i);
      const c = h('canvas.pic-diff-canvas');
      const cell = 14, dpr = devicePixelRatio || 1;
      c.width = 16 * cell * dpr; c.height = 16 * cell * dpr; c.style.width = `${16 * cell}px`; c.style.height = `${16 * cell}px`;
      const g = c.getContext('2d'); g.scale(dpr, dpr);
      const ds = new Set(diff);
      for (let i = 0; i < 256; i++) {
        const x = (i % 16) * cell, y = Math.floor(i / 16) * cell;
        const a = `rgb(${pic.palette[i * 3]},${pic.palette[i * 3 + 1]},${pic.palette[i * 3 + 2]})`, b = `rgb(${op[i * 3]},${op[i * 3 + 1]},${op[i * 3 + 2]})`;
        if (!ds.has(i)) { g.globalAlpha = 0.22; g.fillStyle = a; g.fillRect(x + 0.5, y + 0.5, cell - 1, cell - 1); g.globalAlpha = 1; continue; }
        g.fillStyle = a; g.beginPath(); g.moveTo(x + 0.5, y + 0.5); g.lineTo(x + cell - 0.5, y + 0.5); g.lineTo(x + 0.5, y + cell - 0.5); g.fill();
        g.fillStyle = b; g.beginPath(); g.moveTo(x + cell - 0.5, y + 0.5); g.lineTo(x + cell - 0.5, y + cell - 0.5); g.lineTo(x + 0.5, y + cell - 0.5); g.fill();
      }
      c.addEventListener('click', (e) => { const r = c.getBoundingClientRect(); const i = Math.floor((e.clientY - r.top) / cell) * 16 + Math.floor((e.clientX - r.left) / cell); if (i >= 0 && i < 256) selectIndex(locked === i ? null : i); });
      const ranges = toRanges(diff);
      out.append(
        h('div.pic-diff-sum', diff.length ? h('span', h('b', String(diff.length)), ' entries differ · ', h('b', String(256 - diff.length)), ' identical') : h('span.tone-good', 'Identical palettes')),
        diff.length ? c : null,
        diff.length ? h('div.pic-diff-ranges.mono', ranges.slice(0, 12).join(', ') + (ranges.length > 12 ? ` … (+${ranges.length - 12})` : '')) : null,
        h('p.side-hint', 'Top-left half: this picture · bottom-right: ', h('a.link', { href: ctx.routes.asset(other, { in: other.category }) }, other.name), '. Faded entries are identical.'));
    };
    sel.addEventListener('change', run);
    if (sel.value) run();
    return box;
  }

  // ------------------------------------------------------------------ comparison
  async function ensurePartner() {
    if (!partnerPath) return null;
    if (partner?.asset.id === partnerPath) return partner;
    const a = ctx.data.get(partnerPath);
    if (!a) return null;
    const p = await loadPicture(a, ctx);
    const canvas = isMaskAsset(a) ? indexedCanvas(p.pixels, p.width, p.height, null, paletteLut32(MASK_PALETTE)) : indexedCanvas(p.pixels, p.width, p.height, p.palette);
    partner = { asset: a, pic: p, canvas };
    return partner;
  }
  function paneHead(a, picx, isPrimary) {
    return [h('a.pic-pane-title', { href: isPrimary ? null : ctx.routes.asset(a, { in: a.category }) }, h('span.mono', a.name), h('span.dim', ` ${titleOf(a, gd)}`)), h('span.dim.mono', `${picx.width}×${picx.height} · ${picx.format}`)];
  }

  // ------------------------------------------------------------------ toolbar (tab row)
  let wipeRange = null;
  const extra = h('div.pic-extra');
  ctx.tabsExtra?.replaceChildren(extra);
  const MODE_LABEL = { image: isMask ? 'Mask' : 'Image', blend: isMask ? 'On track' : 'Mask overlay', compare: 'Compare' };
  const MODE_TIP = { image: isMask ? 'False-colour mask values' : 'The picture', blend: isMask ? 'Blend the mask over its track background' : 'Overlay this track’s mask (MASKS/TRACKnnM)', compare: 'Compare with another picture' };
  const modeSeg = createSegmented({ items: modes.map((m) => ({ value: m, label: MODE_LABEL[m], title: `${MODE_TIP[m]} (V)` })), value: mode, ariaLabel: 'View mode', onChange: (m) => setMode(m) });
  function renderExtra() {
    const parts = [modeSeg.el];
    wipeRange = null;
    if (mode === 'blend') {
      const r = h('input.pic-range', { type: 'range', min: '0', max: '100', value: String(Math.round(opacity * 100)), 'aria-label': 'Mask opacity', attrs: { 'data-tip': 'Mask opacity' } });
      const lab = h('span.pic-range-val.mono', `${Math.round(opacity * 100)}%`);
      r.addEventListener('input', () => { opacity = Number(r.value) / 100; lab.textContent = `${r.value}%`; setS('maskOpacity', opacity); stage.redraw(); });
      parts.push(h('label.pic-ctl', h('span.dim', 'Opacity'), r, lab));
    }
    if (mode === 'compare') {
      const opts = ctx.data.assets.filter((a) => a.ext === 'LB_' && a.source === 'iso' && !a.cdOnly && a.id !== asset.id);
      const sel = h('select.select.select-sm.pic-select', { 'aria-label': 'Compare with', on: { change: () => { partnerPath = sel.value; setMode('compare', true); } } },
        ['PICTURES', 'TRACKS', 'MASKS'].map((dir) => h('optgroup', { label: dir }, opts.filter((a) => a.dir === dir).map((a) => h('option', { value: a.id, selected: a.id === partnerPath }, a.name)))));
      const styleSeg = createSegmented({ items: [{ value: 'side', label: 'Side by side' }, { value: 'wipe', label: 'Wipe' }], value: cmpStyle, ariaLabel: 'Compare style', onChange: (v) => { cmpStyle = v; setS('compareStyle', v); setMode('compare', true); } });
      parts.push(h('label.pic-ctl', h('span.dim', 'with'), sel), styleSeg.el);
    }
    extra.replaceChildren(...parts);
  }

  let modeGen = 0;
  async function setMode(m, force = false) {
    if (m === mode && !force) return;
    const gen = ++modeGen;
    mode = m; modeSeg.set(m); setS(`mode.${kind}`, m);
    renderExtra();
    root.dataset.mode = m;
    try {
      if (m === 'blend') await ensureBlendSources();
      if (m === 'compare') await ensurePartner();
    } catch (e) { ctx.toast(`Could not load: ${e.message}`, { kind: 'error' }); }
    if (ctx.disposed || gen !== modeGen) return;
    // panes
    const side2 = m === 'compare' && cmpStyle === 'side' && partner;
    panes.classList.toggle('two', !!side2);
    root.classList.toggle('pic-comparing', m === 'compare');
    root.classList.toggle('pic-two', !!side2);
    if (side2) {
      if (!paneB.isConnected) panes.append(paneB);
      headA.replaceChildren(...paneHead(asset, pic, true));
      headB.replaceChildren(...paneHead(partner.asset, partner.pic, false));
      if (!stageB) { stageB = createStage(hostB, { settings: ctx.settings, exportName: partner.asset.base }); }
      stageB.setImage(isMaskAsset(partner.asset) ? { width: partner.pic.width, height: partner.pic.height, indices: partner.pic.pixels, palette: MASK_PALETTE } : { width: partner.pic.width, height: partner.pic.height, indices: partner.pic.pixels, palette: partner.pic.palette });
    } else {
      paneB.remove();
      stageB?.dispose(); stageB = null;
      headA.replaceChildren();
    }
    hostA.classList.remove('pic-wipe-hot');
    renderLegend();
    showBase();
    stage.zoomTo('fit');
    stage.redraw();
  }
  cleanups.push(() => stageB?.dispose());

  // ------------------------------------------------------------------ sequence strip
  const seqKey = Object.keys(SEQUENCES).find((k) => SEQUENCES[k].includes(asset.path)) || (kind === 'preview' ? 'previews' : null);
  if (seqKey) main.append(renderStrip(seqKey));
  function renderStrip(key) {
    const list = key === 'previews' ? Array.from({ length: 30 }, (_, i) => `PICTURES/PRE${pad2(i + 1)}.LB_`) : SEQUENCES[key];
    const collapsed = S('stripCollapsed', false);
    const wrap = h('div.pic-strip', { class: collapsed ? 'collapsed' : '' });
    const items = h('div.pic-strip-items', { role: 'list' });
    const playBtn = key !== 'previews' ? button({ icon: strips.playing === key ? 'pause' : 'play', title: 'Play sequence (P)', size: 'sm', onClick: () => togglePlay() }) : null;
    const colBtn = button({ icon: 'chevronDown', title: 'Hide strip', size: 'sm', onClick: () => { const c = !wrap.classList.contains('collapsed'); wrap.classList.toggle('collapsed', c); setS('stripCollapsed', c); } });
    const label = key === 'previews' ? 'Loading screens' : key === 'boot' ? 'Boot sequence' : 'Game over → credits';
    wrap.append(h('div.pic-strip-head', h('span.side-title', label), h('span.dim.mono', `${list.indexOf(asset.path) + 1} / ${list.length}`), h('div.spacer'), playBtn, colBtn), items);
    list.forEach((p, i) => {
      const a = ctx.data.get(p);
      if (!a) return;
      const cur = p === asset.path;
      const tn = trackNo(a);
      const thumb = h('div.pic-strip-thumb');
      const el = h('a.pic-strip-item', { href: ctx.routes.asset(a, { in: 'pictures' }), role: 'listitem', class: cur ? 'current' : '', 'aria-current': cur ? 'true' : null, attrs: { 'data-tip': titleOf(a, gd) } },
        thumb, h('span.pic-strip-label', key === 'previews' ? `${pad2(tn)} ${gd?.tracks?.[tn - 1]?.name || ''}` : `${i + 1}. ${a.base}`));
      items.append(el);
      // TINY (80×60) is perfect here; ILBMs without one fall back to the grid thumbnail.
      loadTiny(a, ctx).then((t) => {
        if (ctx.disposed) return;
        if (t) { const c = indexedCanvas(t.pixels, t.width, t.height, t.palette); c.className = 'pixelated'; thumb.append(c); return; }
        return Promise.resolve(ctx.registry.thumbnail(a, ctx, { priority: 0 })).then((bmp) => { if (bmp && !ctx.disposed) { const c = h('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); thumb.append(c); } });
      }).catch(() => {});
      if (cur) requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', inline: 'center' }));
    });
    return wrap;
  }
  let playTimer = 0;
  function togglePlay() {
    if (!seqKey || seqKey === 'previews') return;
    strips.playing = strips.playing === seqKey ? null : seqKey;
    main.querySelector('.pic-strip-head .btn')?.setIcon?.(strips.playing ? 'pause' : 'play');
    schedulePlay();
  }
  function schedulePlay() {
    clearTimeout(playTimer);
    if (!seqKey || strips.playing !== seqKey) return;
    playTimer = setTimeout(() => {
      const list = SEQUENCES[seqKey];
      const next = list[(list.indexOf(asset.path) + 1) % list.length];
      ctx.navigate(ctx.routes.asset(next, { in: 'pictures' }), { replace: true });
    }, 3000);
  }
  schedulePlay();
  cleanups.push(() => clearTimeout(playTimer));

  // ------------------------------------------------------------------ inspector + actions
  ctx.setInspector(pictureSections(asset, pic, gd, ctx, { onChunk: (i) => openChunkTab(ctx, asset, i) }));

  function exportComposite() {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.drawImage(stage.source, 0, 0);
    if (mode === 'blend' && overlayCanvas) { g.globalAlpha = opacity; g.drawImage(overlayCanvas, 0, 0); }
    download(c, `${asset.base}${mode === 'blend' ? (isMask ? '-on-track' : '-mask') : isMask ? '-falsecolour' : ''}.png`);
  }
  const palText = (fmt) => {
    const p = pic.palette;
    if (fmt === 'gpl') return `GIMP Palette\nName: ${asset.base}\nColumns: 16\n#\n${Array.from({ length: 256 }, (_, i) => `${String(p[i * 3]).padStart(3)} ${String(p[i * 3 + 1]).padStart(3)} ${String(p[i * 3 + 2]).padStart(3)}\t${i}`).join('\n')}\n`;
    return `JASC-PAL\r\n0100\r\n256\r\n${Array.from({ length: 256 }, (_, i) => `${p[i * 3]} ${p[i * 3 + 1]} ${p[i * 3 + 2]}`).join('\r\n')}\r\n`;
  };
  const exportBtn = button({ icon: 'download', label: 'PNG', title: 'Export the full image at 1× (as currently shown)', variant: 'subtle', size: 'sm', onClick: exportComposite });
  const moreBtn = button({ icon: 'chevronDown', title: 'More exports', variant: 'ghost', size: 'sm', onClick: () => menu(moreBtn, [
    { label: 'PNG — as shown', onSelect: exportComposite },
    { label: 'PNG — original colours', onSelect: () => download(indexedCanvas(pic.pixels, W, H, pic.palette), `${asset.base}.png`) },
    { divider: true },
    { label: 'Palette — GIMP .gpl', onSelect: () => download(new Blob([palText('gpl')], { type: 'text/plain' }), `${asset.base}.gpl`) },
    { label: 'Palette — JASC .pal', onSelect: () => download(new Blob([palText('pal')], { type: 'text/plain' }), `${asset.base}.pal`) },
    { label: 'Palette — copy hex list', onSelect: async () => { const p = pic.palette; if (await ctx.ui.copyText(Array.from({ length: 256 }, (_, i) => `#${hex(p[i * 3])}${hex(p[i * 3 + 1])}${hex(p[i * 3 + 2])}`).join('\n'))) ctx.toast('Copied 256 colours'); } },
  ], { placement: 'bottom-end' }) });
  ctx.setActions([exportBtn, moreBtn]);

  // ------------------------------------------------------------------ keys
  ctx.keys({
    v: { fn: () => setMode(modes[(modes.indexOf(mode) + 1) % modes.length]), desc: 'Picture: cycle view mode (image / mask / compare)' },
    o: { fn: () => (modes.includes('blend') ? setMode(mode === 'blend' ? 'image' : 'blend') : false), desc: 'Picture: toggle mask overlay' },
    w: { fn: () => { if (mode !== 'compare') { cmpStyle = 'wipe'; setS('compareStyle', 'wipe'); setMode('compare'); } else { cmpStyle = cmpStyle === 'wipe' ? 'side' : 'wipe'; setS('compareStyle', cmpStyle); setMode('compare', true); } }, desc: 'Picture: wipe / side-by-side comparison' },
    p: { fn: () => (seqKey && seqKey !== 'previews' ? togglePlay() : false), desc: 'Picture: play sequence (credits / boot)' },
    Escape: { fn: () => {
      if (locked != null || band || maskSel) { locked = null; band = null; maskSel = null; pal?.select(null); applyHighlight(); renderBands(); renderLegend(); return undefined; }
      if (mode !== 'image') { setMode('image'); return undefined; }
      return false; // nothing to clear: the shell goes back to the list the user came from
    }, desc: 'Picture: clear highlight / back to image / back to list' },
  });

  // ------------------------------------------------------------------ go
  root.dataset.mode = mode;
  renderExtra();
  if (mode !== 'image') await setMode(mode, true); else showBase();
  stage.el.focus({ preventScroll: true });
  return () => { hostA.removeEventListener('pointerdown', onDown, true); hostA.removeEventListener('pointermove', onMove, true); hostA.removeEventListener('pointerup', onUp, true); cleanups.forEach((f) => { try { f(); } catch (e) { console.error(e); } }); };
}

function toRanges(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let j = i; while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    out.push(i === j ? String(list[i]) : `${list[i]}–${list[j]}`); i = j;
  }
  return out;
}
