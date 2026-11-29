// Track explorer: the background in the shared pixel stage plus every logic layer of the track as toggleable,
// fadeable overlays, the AI racing lines, start grid, line schedule, motion rosettes, a live "what is here"
// probe and a ghost car that drives a racing line. All decoded at runtime from the CD (model.js).
import * as M from './model.js';
import { racePalette, pickFrame, blitCar, headingFromVector } from './cars.js';
import { rasterLayer, rasterMask, rasterCutout, labelPoints, cellBBox, LINE_COLORS, speedColor, styleFor, labelFor, belongs, LAYER_OF, MASK_STYLE, maskClass, rgbCss } from './layers.js';
import { describeValue } from '../../formats/trackdata.js';
import { LIVERIES } from '../../formats/sprite-meta.js';
import { WAYPOINT_RADIUS } from '../../formats/path.js';

const W = 640, H = 480;
const LOCAL_ICONS = {
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.9 8.3 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2',
};
const hex2 = (v) => '0x' + v.toString(16).toUpperCase().padStart(2, '0');

/** Layer catalogue (order = draw order bottom → top, except vectors). */
export const LAYERS = [
  { id: 'bg', name: 'Background', sub: 'TRACKS/TRACKnn.LB_', key: 'o', kind: 'base' },
  { id: 'mask', name: 'Occlusion mask', sub: 'MASKS/TRACKnnM.LB_', key: 'x', kind: 'mask' },
  { id: 'zones', name: 'Car look / motion zones', sub: 'DATA layer 0', key: 'z', kind: 'data' },
  { id: 'level', name: 'Height level', sub: 'DATA layer 2 · bridges', key: 'h', kind: 'data' },
  { id: 'surface', name: 'Surface & triggers', sub: 'DATA layer 1 · checkpoints, pits', key: 's', kind: 'data' },
  { id: 'sectors', name: 'Lap sectors', sub: 'DATA layer 3 · 0x10..', key: 'k', kind: 'data' },
  { id: 'walls', name: 'Walls', sub: 'DATA layer 3 · 1..15', key: 'w', kind: 'data' },
  { id: 'draw', name: 'Draw-level override', sub: 'DATA layer 4 · no visible effect', key: null, kind: 'data' },
  { id: 'grid', name: 'Start grid', sub: 'NITRO.EXE · CARDD sprites', key: 'c', kind: 'cars' },
  { id: 'lights', name: 'Start-light gantry', sub: 'SPRITES/TRAFnn.SP_', key: 'f', kind: 'lights' },
  { id: 'lines', name: 'AI racing lines', sub: 'PATHS/P_nn_0k.BI_', key: 'l', kind: 'lines' },
];
const DEFAULTS = { bg: { on: true, op: 1 }, mask: { on: false, op: 0.85, mode: 'false' }, zones: { on: false, op: 0.9 }, level: { on: false, op: 0.9 }, surface: { on: false, op: 0.9 },
  sectors: { on: false, op: 0.9 }, walls: { on: false, op: 0.9 }, draw: { on: false, op: 0.9 }, grid: { on: true, op: 1 }, lights: { on: false, op: 1 }, lines: { on: true, op: 1 } };

export async function renderExplorer(container, n, ctx, { preset = null, openFull = null } = {}) {
  const { h, createStage, createSplit, createSegmented, button, formatInt, svg } = ctx.ui;
  const icon = (name, size = 16) => (LOCAL_ICONS[name]
    ? svg('svg', { class: 'icon', width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d: LOCAL_ICONS[name] }))
    : ctx.ui.icon(name, size));
  const T = await M.loadTrack(ctx, n);
  if (ctx.disposed) return;
  const persist = !preset;
  const saved = persist ? ctx.settings.get('track.layers', {}) : {};
  const S = {
    L: Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, { ...v, ...(saved[k] || {}) }])),
    lineOn: Array.from({ length: 8 }, (_, k) => !T.paths[k].empty),
    focus: {}, // layerId -> Set
    hoverLine: null, hoverLines: null, hoverWp: null, pin: null, hover: null,
    arrows: persist ? ctx.settings.get('track.arrows', true) : true,
    dots: persist ? ctx.settings.get('track.dots', true) : true,
    occlude: true, labels: true,
    ghost: { line: T.paths.findIndex((p) => !p.empty), playing: false, mult: 1, livery: 0, s: 0, v: 0, wp: 0, heading: 0, level: 0, info: null },
  };
  if (preset) applyPreset(preset);
  const saveLayers = () => { if (persist) ctx.settings.set('track.layers', S.L); };
  const D = T.data.layers;
  const meta = { sectorCount: T.facts.sectors };
  const racePal = racePalette(T.bg.palette, T.gd?.spritePaletteTint);
  const nonEmpty = T.paths.filter((p) => !p.empty).map((p) => p.index);
  const pitLine = T.facts.pits ? 7 : null;

  function applyPreset(p) {
    for (const k of Object.keys(S.L)) S.L[k].on = k === 'bg';
    for (const k of p.layers || []) S.L[k].on = true;
    if (p.line != null) S.lineOn = S.lineOn.map((_, k) => k === p.line);
    if (p.maskMode) S.L.mask.mode = p.maskMode;
  }

  // ------------------------------------------------------------------ layout
  const root = h('div.trk');
  container.append(root);
  const split = createSplit(root, { side: 'start', size: 312, min: 260, max: 460, storageKey: 'track.panel', autoCollapseBelow: 720 });
  const panel = h('div.trk-panel');
  split.side.append(panel);
  const main = h('div.trk-main');
  split.main.append(main);
  const probeEl = h('div.trk-probe', { 'aria-live': 'off' });
  const ghostHud = h('div.trk-ghost-hud', { hidden: true });
  const stage = createStage(main, {
    settings: ctx.settings, exportName: `TRACK${T.id}`,
    onHover: (info) => { S.hover = info; onHover(info); },
    onClick: (info) => { if (S.hoverWp) { setGhostLine(S.hoverWp.line, S.hoverWp.i); return; } S.pin = S.pin && S.pin.x === info.x && S.pin.y === info.y ? null : { x: info.x, y: info.y }; updateProbe(); stage.redraw(); },
  });
  main.append(probeEl, ghostHud);
  stage.setImage({ width: T.bg.width, height: T.bg.height, indices: T.bg.pixels, palette: T.bg.palette });

  // ------------------------------------------------------------------ caches
  const canv = {};
  const layerCanvas = (id) => {
    const f = S.focus[id];
    const key = `${id}:${S.L.mask.mode}:${f ? [...f].join(',') : ''}`;
    if (canv[id]?.key === key) return canv[id].c;
    let c;
    if (id === 'mask') c = S.L.mask.mode === 'cutout' ? rasterCutout(T.bg, T.mask.pixels) : rasterMask(T.mask.pixels, { focus: f });
    else c = rasterLayer(D[LAYER_OF[id]].cells, id, { focus: f, meta });
    canv[id] = { key, c };
    return c;
  };
  const cpLabels = labelPoints(D[1].cells, (v) => v >= 0xf6);
  const secLabels = labelPoints(D[3].cells, (v) => v >= 0x11 && v <= 0x3b);
  const finishBox = cellBBox(D[1].cells, (v) => v === 0xff);
  const pitLabels = labelPoints(D[1].cells, (v) => v >= 0x80 && v <= 0x83);

  // sprites (lazy)
  const spr = { cardd: null, carnn: null, traf: null, trafCanvas: null };
  const sprReady = Promise.all([
    M.sprites(ctx, 'SPRITES/CARDD.SP_').then((s) => { spr.cardd = s; }),
    T.carBank ? M.sprites(ctx, T.carBank).then((s) => { spr.carnn = s; }).catch(() => {}) : null,
    M.sprites(ctx, `SPRITES/TRAF${T.id}.SP_`).then((s) => { spr.traf = s; spr.trafCanvas = frameCanvas(s.frames[0], T.bg.palette); }).catch(() => {}),
  ]).then(() => { if (!ctx.disposed) { gridCanvas = null; stage.redraw(); renderLightsPreview(); updateProbe(); } });

  function frameCanvas(fr, pal) {
    const c = document.createElement('canvas'); c.width = fr.width; c.height = fr.height;
    c.getContext('2d').putImageData(ctx.ui.indexedToImageData(fr.pixels, fr.width, fr.height, pal, 0), 0, 0);
    return c;
  }
  const sample = (L, x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : D[L].cells[(y >> 2) * 160 + (x >> 2)]);
  function carAt(x, y, heading, livery, { level = null, key = 'car' } = {}) {
    if (!spr.cardd) return null;
    const zone = sample(0, x, y);
    const l2 = level ?? sample(2, x, y);
    const upper = l2 !== 0 && l2 !== 3;
    const pf = pickFrame({ heading, zone, x, y, livery, carnn: spr.carnn });
    const set = pf.source === 'carnn' ? spr.carnn : spr.cardd;
    const fr = set.frames[pf.frame];
    if (!fr) return null;
    const b = blitCar(fr, { mirror: pf.mirror, px: x, py: y, upper, mask: T.mask.pixels, palette: racePal, useMask: S.occlude, key });
    return { ...b, pf, upper, zone, l2 };
  }
  let gridCanvas = null;
  function buildGrid() {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    (T.grid || []).forEach((p, k) => { const b = carAt(p.x, p.y, p.heading, k); if (b) g.drawImage(b.canvas, b.x0, b.y0); });
    return c;
  }

  // ------------------------------------------------------------------ overlay painting
  const surround = () => getComputedStyle(document.documentElement).getPropertyValue('--bg-0').trim() || '#0b0c0e';
  function paint(g, view, { exporting = false } = {}) {
    const z = view.zoom;
    const [ox, oy] = view.toScreen(0, 0);
    const iw = W * z, ih = H * z;
    g.imageSmoothingEnabled = z < 1;
    const img = (c, alpha) => { if (alpha <= 0) return; g.globalAlpha = alpha; g.drawImage(c, ox, oy, iw, ih); g.globalAlpha = 1; };
    const L = S.L;
    if (!L.bg.on || L.bg.op < 1) { g.fillStyle = surround(); g.globalAlpha = L.bg.on ? 1 - L.bg.op : 1; g.fillRect(ox, oy, iw, ih); g.globalAlpha = 1; }
    if (L.mask.on) img(layerCanvas('mask'), L.mask.op);
    for (const id of ['zones', 'level', 'surface', 'sectors', 'walls', 'draw']) {
      const show = L[id].on || (S.peek === id);
      if (show) img(layerCanvas(id), L[id].on ? L[id].op : 0.9);
    }
    if (L.lights.on && spr.trafCanvas && finishBox) {
      const fr = spr.traf.frames[0];
      const cx = (finishBox.x0 + finishBox.x1) / 2, cy = (finishBox.y0 + finishBox.y1) / 2;
      const x0 = Math.round(cx - fr.hotX), y0 = Math.round(cy - fr.hotY);
      g.globalAlpha = L.lights.op;
      g.drawImage(spr.trafCanvas, ox + x0 * z, oy + y0 * z, fr.width * z, fr.height * z);
      g.globalAlpha = 1;
      if (!exporting) {
        g.setLineDash([4, 3]); g.strokeStyle = 'rgba(242,201,76,.9)'; g.lineWidth = 1;
        g.strokeRect(ox + x0 * z - 0.5, oy + y0 * z - 0.5, fr.width * z + 1, fr.height * z + 1); g.setLineDash([]);
        tag(g, ox + x0 * z, oy + y0 * z - 4, 'placement illustrative · position not decoded', 'rgba(242,201,76,.95)', 'bl');
      }
    }
    if (L.grid.on && spr.cardd) { if (!gridCanvas) gridCanvas = buildGrid(); img(gridCanvas, L.grid.op); }
    if (S.ghost.info && (S.ghost.playing || S.ghost.s > 0)) {
      const b = S.ghost.info;
      if (!exporting && S.ghost.pos) {
        const [gx, gy] = [ox + S.ghost.pos.x * z, oy + S.ghost.pos.y * z];
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 180);
        g.beginPath(); g.arc(gx, gy, Math.max(14, 20 * z) + pulse * 3, 0, Math.PI * 2);
        g.strokeStyle = LINE_COLORS[S.ghost.line]; g.globalAlpha = 0.5 + pulse * 0.4; g.lineWidth = 2; g.stroke(); g.globalAlpha = 1;
      }
      g.drawImage(b.canvas, ox + b.x0 * z, oy + b.y0 * z, b.w * z, b.h * z);
    }
    // ---- vectors
    g.imageSmoothingEnabled = true;
    const P = (x, y) => [ox + x * z, oy + y * z];
    if (L.grid.on && S.labels && T.grid) {
      T.grid.forEach((p, k) => { const [sx, sy] = P(p.x, p.y); if (z >= 1) badge(g, sx + 9 * z, sy - 8 * z, `${k + 1}`, 'rgba(10,11,13,.85)', '#fff', 9); });
    }
    if (L.surface.on || S.peek === 'surface') {
      for (const [v, p] of cpLabels) {
        const [sx, sy] = P(p.x, p.y);
        if (v === 0xff) badge(g, sx, sy, 'FINISH', '#0b0c0e', '#fff', 10, '#fff');
        else badge(g, sx, sy, String(v - 0xf5), '#f2c94c', '#160a04', 10);
      }
      for (const [v, p] of pitLabels) { const [sx, sy] = P(p.x, p.y); badge(g, sx, sy, `PIT ${v - 0x7f}`, '#a78bfa', '#120a24', 9); }
    }
    if (L.sectors.on || S.peek === 'sectors') {
      for (const [v, p] of secLabels) { const [sx, sy] = P(p.x, p.y); const st = styleFor('sectors', v, meta); badge(g, sx, sy, `S${v - 0x11}`, rgbCss(st.rgb), '#0b0c0e', 9); }
    }
    if (L.lines.on) drawLines(g, P, z, exporting);
    if (S.hoverWp && !exporting) {
      const p = T.paths[S.hoverWp.line].points[S.hoverWp.i];
      const [sx, sy] = P(p.x, p.y);
      g.beginPath(); g.arc(sx, sy, WAYPOINT_RADIUS * z, 0, Math.PI * 2);
      g.fillStyle = 'rgba(255,255,255,.06)'; g.fill();
      g.setLineDash([5, 4]); g.strokeStyle = LINE_COLORS[S.hoverWp.line]; g.lineWidth = 1.5; g.stroke(); g.setLineDash([]);
      tag(g, sx + WAYPOINT_RADIUS * z * 0.72, sy - WAYPOINT_RADIUS * z * 0.72, `64 px capture radius · then sector must be ${p.sector}`, LINE_COLORS[S.hoverWp.line], 'bl');
    }
    if (S.pin && !exporting) {
      const [sx, sy] = P(S.pin.x + 0.5, S.pin.y + 0.5);
      g.strokeStyle = '#fff'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(sx - 10, sy); g.lineTo(sx - 3, sy); g.moveTo(sx + 3, sy); g.lineTo(sx + 10, sy); g.moveTo(sx, sy - 10); g.lineTo(sx, sy - 3); g.moveTo(sx, sy + 3); g.lineTo(sx, sy + 10); g.stroke();
      const c0 = P((S.pin.x >> 2) * 4, (S.pin.y >> 2) * 4);
      g.strokeStyle = 'rgba(69,198,232,.9)'; g.strokeRect(c0[0], c0[1], 4 * z, 4 * z);
    }
  }

  function drawLines(g, P, z, exporting) {
    const order = [...nonEmpty].sort((a, b) => (a === S.hoverLine) - (b === S.hoverLine));
    const lw = Math.max(1.25, Math.min(3, z * 1.1));
    for (const k of order) {
      if (!S.lineOn[k]) continue;
      const pts = T.paths[k].points;
      const hl = S.hoverLine != null ? S.hoverLine === k : S.hoverLines ? S.hoverLines.has(k) : true;
      const alpha = (hl ? 1 : 0.14) * S.L.lines.op;
      const col = LINE_COLORS[k];
      g.globalAlpha = alpha;
      g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath();
      pts.forEach((p, i) => { const [x, y] = P(p.x, p.y); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
      g.closePath();
      g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = lw + 2; g.stroke();
      g.strokeStyle = col; g.lineWidth = lw; g.stroke();
      if (S.arrows) {
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          const [x1, y1] = P(a.x, a.y), [x2, y2] = P(b.x, b.y);
          const len = Math.hypot(x2 - x1, y2 - y1);
          if (len < 26) continue;
          const ux = (x2 - x1) / len, uy = (y2 - y1) / len, mx = (x1 + x2) / 2, my = (y1 + y2) / 2, s = Math.max(3.5, lw * 2.2);
          g.beginPath(); g.moveTo(mx + ux * s, my + uy * s); g.lineTo(mx - ux * s - uy * s, my - uy * s + ux * s); g.lineTo(mx - ux * s * 0.4, my - uy * s * 0.4); g.lineTo(mx - ux * s + uy * s, my - uy * s - ux * s); g.closePath();
          g.fillStyle = col; g.fill(); g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 1; g.stroke();
        }
      }
      if (S.dots) {
        pts.forEach((p, i) => {
          const [x, y] = P(p.x, p.y);
          const r = (2.2 + 4 * (1 - Math.min(100, p.speed) / 100)) * Math.max(0.8, Math.min(1.6, z * 0.7));
          g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
          g.fillStyle = speedColor(p.speed); g.fill();
          g.lineWidth = i === 0 ? 2 : 1; g.strokeStyle = i === 0 ? '#fff' : 'rgba(0,0,0,.7)'; g.stroke();
        });
      }
      if (S.labels && pts.length) {
        const [x, y] = P(pts[0].x, pts[0].y);
        badge(g, x + 12, y - 10, k === pitLine ? `L${k} · PIT` : `L${k}`, col, '#0b0c0e', 9);
      }
      g.globalAlpha = 1;
      if (S.hoverWp && S.hoverWp.line === k && !exporting) {
        const p = pts[S.hoverWp.i]; const [x, y] = P(p.x, p.y);
        g.beginPath(); g.arc(x, y, 8, 0, Math.PI * 2); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
        tag(g, x + 10, y + 14, `L${k} #${S.hoverWp.i} · ${p.speed}% · sector ${p.sector}`, col, 'tl');
      }
    }
  }
  function badge(g, x, y, text, bgc, fg, size = 10, border = null) {
    g.font = `700 ${size}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    const w = g.measureText(text).width + 8, hh = size + 6;
    g.fillStyle = bgc; g.beginPath(); g.roundRect(x - w / 2, y - hh / 2, w, hh, 3); g.fill();
    if (border) { g.strokeStyle = border; g.lineWidth = 1; g.stroke(); }
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y + 0.5);
    g.textAlign = 'start'; g.textBaseline = 'alphabetic';
  }
  function tag(g, x, y, text, col, anchor = 'tl') {
    g.font = '600 10.5px ui-sans-serif, -apple-system, system-ui, sans-serif';
    const w = g.measureText(text).width + 10, hh = 18;
    const X = x, Y = anchor === 'bl' ? y - hh : y;
    g.fillStyle = 'rgba(10,11,13,.88)'; g.beginPath(); g.roundRect(X, Y, w, hh, 4); g.fill();
    g.fillStyle = col; g.fillRect(X, Y + 3, 2, hh - 6);
    g.fillStyle = '#eceef1'; g.textBaseline = 'middle'; g.fillText(text, X + 6, Y + hh / 2 + 0.5); g.textBaseline = 'alphabetic';
  }
  const removeOverlay = stage.addOverlay((g, view) => paint(g, view));
  const redraw = () => stage.redraw();

  // ------------------------------------------------------------------ hover / probe
  function nearestWaypoint(x, y, onlyVisible = true) {
    let best = null;
    for (const k of nonEmpty) {
      if (onlyVisible && (!S.L.lines.on || !S.lineOn[k])) continue;
      T.paths[k].points.forEach((p, i) => { const d = Math.hypot(p.x - x, p.y - y); if (!best || d < best.d) best = { line: k, i, d, p }; });
    }
    return best;
  }
  let probeRaf = 0;
  function onHover(info) {
    let wp = null;
    if (info && S.L.lines.on) {
      const nw = nearestWaypoint(info.x + 0.5, info.y + 0.5);
      if (nw && nw.d * stage.view.zoom < 9) wp = nw;
    }
    const changed = (wp?.line !== S.hoverWp?.line) || (wp?.i !== S.hoverWp?.i);
    S.hoverWp = wp;
    stage.el.classList.toggle('trk-over-wp', !!wp);
    if (changed) redraw();
    if (!probeRaf) probeRaf = requestAnimationFrame(() => { probeRaf = 0; updateProbe(); });
  }
  const probeCar = h('canvas.trk-probe-car.pixelated', { width: 1, height: 1 });
  function updateProbe() {
    const at = S.pin || S.hover;
    if (!at) { probeEl.hidden = true; return; }
    probeEl.hidden = false;
    const { x, y } = at;
    if (!S.pin) { const [sx] = stage.view.toScreen(x, y); probeEl.classList.toggle('right', sx < stage.view.width / 2); }
    const v = [0, 1, 2, 3, 4].map((L) => sample(L, x, y));
    const m = T.mask.pixels[y * W + x];
    const bi = T.bg.pixels[y * W + x];
    const nw = nearestWaypoint(x, y, false);
    const surf = v[1] >= 1 && v[1] <= 15 ? T.surfaceTable[v[1]] : null;
    const l1 = describeValue(1, v[1]), l3 = describeValue(3, v[3]), l2 = describeValue(2, v[2]), l0 = describeValue(0, v[0]);
    const mc = maskClass(m);
    const maskTxt = mc == null ? 'clear: cars drawn normally' : MASK_STYLE[mc].label;
    const motionFile = T.motionFiles[v[0] >= 1 && v[0] <= 7 ? v[0] : 0];
    const row = (k, val, code, sw, sub) => h('div.trk-pr', h('span.trk-pr-k', k), h('span.trk-pr-v', sw ? h('i.trk-sw-dot', { style: { background: sw } }) : null, h('span', val), sub ? h('span.trk-pr-sub', sub) : null), h('span.trk-pr-c.mono', code));
    const st = (id, val) => { const s = belongs(id, val) ? styleFor(id, val, meta) : null; return s ? rgbCss(s.rgb) : null; };
    const p = bi * 3;
    // what a car would look like here (heading from the nearest racing-line segment)
    let carInfo = null;
    if (spr.cardd && nw) {
      const pts = T.paths[nw.line].points, a = pts[nw.i], b = pts[(nw.i + 1) % pts.length];
      const hd = headingFromVector(b.x - a.x, b.y - a.y);
      const car = carAt(x, y, hd, S.ghost.livery, { key: 'probe' });
      if (car) {
        probeCar.width = car.w; probeCar.height = car.h;
        probeCar.getContext('2d').drawImage(car.canvas, 0, 0);
        probeCar.style.width = `${car.w * 2}px`; probeCar.style.height = `${car.h * 2}px`;
        carInfo = h('div.trk-probe-carrow', probeCar, h('div.trk-probe-cartext',
          h('div', `${car.pf.label}${car.pf.mirror ? '' : ''}`),
          h('div.dim', `heading ${hd} · ${car.l2 === 3 ? 'crossing (keeps level; shown as ground)' : car.upper ? 'upper level' : 'ground level'}`),
          h('div.dim', car.hidden ? `${car.hidden} of ${car.total} px hidden by mask` : car.shaded ? `${car.shaded} px shaded (+64)` : 'fully visible')));
      }
    }
    probeEl.replaceChildren(
      h('div.trk-probe-head', S.pin ? icon('hash', 12) : null, h('span.mono', `x ${x}  y ${y}`), h('span.dim.mono', `cell ${x >> 2},${y >> 2}`), h('span.spacer'), S.pin ? h('button.trk-probe-x', { type: 'button', 'aria-label': 'Unpin', on: { click: () => { S.pin = null; updateProbe(); redraw(); } } }, icon('x', 12)) : h('span.dim', 'click to pin')),
      row('Surface', surf ? surf.name : l1.label, hex2(v[1]), st('surface', v[1]), surf ? `${surf.p[3]}% top speed` : null),
      row(belongs('walls', v[3]) ? 'Wall' : 'Sector', l3.label, hex2(v[3]), st(belongs('walls', v[3]) ? 'walls' : 'sectors', v[3])),
      row('Level', l2.label, hex2(v[2]), st('level', v[2])),
      row('Car zone', l0.label, hex2(v[0]), st('zones', v[0]), motionFile ? motionFile.replace('MOTION/', '') : null),
      v[4] !== 2 ? row('Layer 4', describeValue(4, v[4]).label, hex2(v[4]), st('draw', v[4])) : null,
      row('Mask', maskTxt, String(m), mc == null ? null : rgbCss(MASK_STYLE[mc].rgb)),
      row('Pixel', `index ${bi}`, `#${[0, 1, 2].map((c) => T.bg.palette[p + c].toString(16).padStart(2, '0')).join('')}`, `rgb(${T.bg.palette[p]},${T.bg.palette[p + 1]},${T.bg.palette[p + 2]})`),
      nw ? row('Waypoint', `line ${nw.line} #${nw.i} · ${nw.p.speed}%`, `${Math.round(nw.d)} px`, LINE_COLORS[nw.line], nw.d <= WAYPOINT_RADIUS ? `within capture radius · sector ${nw.p.sector}` : `sector ${nw.p.sector}`) : null,
      carInfo);
  }
  probeEl.hidden = true;

  // ------------------------------------------------------------------ panel
  const rowsById = {};
  function section(title, body, { open = true, extra = null, id } = {}) {
    const key = `track.sec.${id}`;
    const isOpen = ctx.settings.get(key, open);
    const d = h('details.trk-sec', { open: isOpen }, h('summary.trk-sec-t', icon('chevronDown', 12), h('span', title), h('span.spacer'), extra), body);
    d.addEventListener('toggle', () => ctx.settings.set(key, d.open));
    return d;
  }
  function slider(value, onInput, label) {
    const r = h('input.trk-op', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(value * 100)), 'aria-label': label });
    const upd = () => { r.style.setProperty('--p', `${r.value}%`); };
    r.addEventListener('input', () => { upd(); onInput(Number(r.value) / 100); });
    upd();
    return r;
  }
  function legendFor(id) {
    if (id === 'mask') {
      const counts = { shadow: 0, 32: 0, 254: 0, 255: 0 };
      for (const m of T.mask.pixels) { const c = maskClass(m); if (c != null) counts[c]++; }
      return Object.entries(MASK_STYLE).filter(([k]) => counts[k]).map(([k, s]) => ({ value: k === 'shadow' ? 'shadow' : Number(k), code: s.values, label: s.label, count: counts[k], unit: 'px', color: rgbCss(s.rgb), confidence: 'verified' }));
    }
    const L = D[LAYER_OF[id]];
    return L.values.filter((v) => belongs(id, v)).map((v) => {
      const s = styleFor(id, v, meta);
      const lb = labelFor(id, v, T.surfaceTable);
      return { value: v, code: lb.code, label: lb.label, detail: lb.detail, count: L.histogram[v], unit: 'cells', color: s ? rgbCss(s.rgb) : null, pattern: s?.pattern, confidence: lb.confidence, speed: id === 'surface' && v <= 15 ? T.surfaceTable[v]?.p[3] : null };
    });
  }
  function setFocus(id, set) {
    S.focus[id] = set && set.size ? set : null;
    redraw();
  }
  function layerRow(def) {
    const st = S.L[def.id];
    const eye = h('button.trk-eye', { type: 'button', 'aria-label': `Show ${def.name}`, attrs: { 'aria-pressed': String(st.on), 'data-tip': def.key ? `Toggle (${def.key.toUpperCase()})` : 'Toggle' } }, icon(st.on ? 'eye' : 'eyeOff', 14));
    const swatch = h('span.trk-lsw', { dataset: { layer: def.id } });
    const expBtn = h('button.trk-exp', { type: 'button', 'aria-label': `Details for ${def.name}`, 'aria-expanded': 'false' }, icon('chevronRight', 12));
    const detail = h('div.trk-ldetail', { hidden: true });
    const row = h('div.trk-layer', { class: st.on ? 'on' : '' },
      h('div.trk-lrow', eye, swatch, h('button.trk-lname', { type: 'button', on: { click: () => toggleExpand() } }, h('span.trk-lt', def.name), h('span.trk-ls', def.sub.replace('nn', T.id))), def.key ? h('kbd.trk-kbd', def.key.toUpperCase()) : null, expBtn),
      detail);
    let built = false;
    function toggleExpand(force) {
      const open = force ?? detail.hidden;
      detail.hidden = !open; expBtn.setAttribute('aria-expanded', String(open)); row.classList.toggle('expanded', open);
      if (open && !built) { built = true; buildDetail(); }
    }
    function buildDetail() {
      const op = slider(st.op, (v) => { st.op = v; if (!st.on) setOn(true); saveLayers(); redraw(); }, `${def.name} opacity`);
      detail.append(h('div.trk-oprow', h('span.dim', 'Opacity'), op));
      if (def.id === 'mask') {
        const seg = createSegmented({ items: [{ value: 'false', label: 'False colour' }, { value: 'cutout', label: 'What covers cars' }], value: st.mode, onChange: (v) => { st.mode = v; saveLayers(); legendEl.hidden = v === 'cutout'; cutHint.hidden = v !== 'cutout'; if (!st.on) setOn(true); redraw(); } });
        const cutHint = h('p.trk-hint', { hidden: st.mode !== 'cutout' }, 'Only the art that the game draws over ground-level cars keeps its colour: white = foreground (mask 255), orange tint = upper-level scenery (254), blue tint = under a bridge (32). Grid cars and the ghost always use the real blitter rules.');
        detail.append(h('div.trk-oprow', seg.el), cutHint);
        const legendEl = legendList('mask');
        legendEl.hidden = st.mode === 'cutout';
        detail.append(legendEl);
      } else if (def.kind === 'data') {
        detail.append(legendList(def.id));
        if (def.id === 'draw') detail.append(h('p.trk-hint', 'The game writes this flag every frame, then layer 2 overwrites the same flag (tracks.md §4, layer 4), so it never reaches the blitter. Only tracks 1 and 4 contain value 1.'));
        if (def.id === 'zones') detail.append(h('p.trk-hint', '1..4 = car drawn from CARnn bank v−1 and moved with MOTION slot v (ramps, banking). 0x10 / 0x11 = CARDD bounce frames alternating on an 8 px checkerboard (sand, rough ground).'));
        if (def.id === 'walls') detail.append(h('p.trk-hint', 'A car is blocked when a probe point hits a value < 8 whose level bit matches (1 = ground, 2 = upper). 4..7 only stop computer cars.'));
      } else if (def.id === 'grid') {
        const occ = button({ label: 'Mask occlusion', size: 'sm', variant: 'subtle', pressed: S.occlude, onClick: () => { S.occlude = !S.occlude; occ.setPressed(S.occlude); gridCanvas = null; redraw(); updateProbe(); } });
        const lab = button({ label: 'Labels', size: 'sm', variant: 'subtle', pressed: S.labels, onClick: () => { S.labels = !S.labels; lab.setPressed(S.labels); redraw(); } });
        detail.append(h('div.trk-oprow', occ, lab), gridList());
      } else if (def.id === 'lights') {
        detail.append(lightsBox);
      } else if (def.id === 'lines') {
        const ar = button({ label: 'Arrows', size: 'sm', variant: 'subtle', pressed: S.arrows, onClick: () => { S.arrows = !S.arrows; ar.setPressed(S.arrows); if (persist) ctx.settings.set('track.arrows', S.arrows); redraw(); } });
        const dt = button({ label: 'Waypoints', size: 'sm', variant: 'subtle', pressed: S.dots, onClick: () => { S.dots = !S.dots; dt.setPressed(S.dots); if (persist) ctx.settings.set('track.dots', S.dots); redraw(); } });
        detail.append(h('div.trk-oprow', ar, dt), speedLegend());
      }
    }
    function setOn(v) {
      st.on = v; eye.setAttribute('aria-pressed', String(v)); eye.replaceChildren(icon(v ? 'eye' : 'eyeOff', 14)); row.classList.toggle('on', v);
      saveLayers(); redraw();
    }
    eye.addEventListener('click', () => setOn(!st.on));
    expBtn.addEventListener('click', () => toggleExpand());
    rowsById[def.id] = { row, setOn, toggleExpand };
    return row;
  }
  function legendList(id) {
    const items = legendFor(id);
    const sel = new Set();
    const maxSpeed = 100;
    const ul = h('ul.trk-legend', { attrs: { 'aria-label': 'Legend' } }, items.map((it) => {
      const li = h('li.trk-leg', { tabindex: '0', attrs: { 'data-tip': it.confidence && it.confidence !== 'verified' ? `meaning: ${it.confidence}` : null } },
        h('span.trk-leg-sw', { style: { background: it.color || 'transparent' }, class: it.pattern ? `pat-${it.pattern}` : '' }),
        h('span.trk-leg-l', h('span.trk-leg-name', it.label, it.confidence && it.confidence !== 'verified' ? h('span.trk-conf', it.confidence === 'guess' ? 'guess' : 'inferred') : null),
          it.speed != null ? h('span.trk-speedbar', h('i', { style: { width: `${Math.min(100, (it.speed / maxSpeed) * 100)}%` } }), h('b', `${it.speed}%`)) : it.detail ? h('span.trk-leg-d', it.detail) : null),
        h('span.trk-leg-c.mono', it.code), h('span.trk-leg-n.mono', formatInt(it.count)));
      const enter = () => { if (!sel.size) setFocus(id, new Set([it.value])); S.peek = S.L[id]?.on ? null : id; redraw(); };
      const leave = () => { if (!sel.size) setFocus(id, null); S.peek = null; redraw(); };
      li.addEventListener('pointerenter', enter); li.addEventListener('pointerleave', leave);
      li.addEventListener('focus', enter); li.addEventListener('blur', leave);
      const click = () => { if (sel.has(it.value)) sel.delete(it.value); else sel.add(it.value); li.classList.toggle('sel', sel.has(it.value)); ul.classList.toggle('has-sel', sel.size > 0); setFocus(id, sel.size ? new Set(sel) : null); if (!S.L[id].on) rowsById[id].setOn(true); };
      li.addEventListener('click', click);
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); click(); } });
      return li;
    }));
    if (!items.length) return h('p.trk-hint', 'No values of this kind on this track.');
    return h('div', ul, h('p.trk-hint', 'Hover a value to isolate it on the track, click to keep it isolated (click more to combine).'));
  }
  function speedLegend() {
    return h('div.trk-speedleg', h('span.dim', 'Target speed'), h('span.trk-ramp'), h('span.mono.dim', '20%'), h('span.mono.dim', '100%'),
      h('p.trk-hint', 'Dot colour = target speed (slow red → green); bigger dots = slower (braking points). Waypoint 0 has a white ring. Hover a dot for its 64 px capture radius; click it to send the ghost car from there.'));
  }
  function gridList() {
    return h('ol.trk-gridlist', (T.grid || []).map((p, k) => h('li', { on: { pointerenter: () => { S.hover = { x: p.x, y: p.y }; updateProbe(); }, click: () => { stage.zoomTo(4); stage.panTo(p.x, p.y); } } },
      h('span.mono.trk-gl-n', String(k + 1)), h('span', LIVERIES[k]), h('span.mono.dim', `${p.x},${p.y} h${p.heading}`))),
    );
  }
  const lightsBox = h('div.trk-lights');
  function renderLightsPreview() {
    if (!spr.trafCanvas) { lightsBox.replaceChildren(h('p.trk-hint', 'Loading…')); return; }
    const c = h('canvas.pixelated.trk-lights-c'); c.width = spr.trafCanvas.width; c.height = spr.trafCanvas.height;
    c.getContext('2d').drawImage(spr.trafCanvas, 0, 0);
    lightsBox.replaceChildren(c, h('p.trk-hint', `${spr.traf.frames[0].width}×${spr.traf.frames[0].height}, rendered with the TRACK${T.id} palette. Lamps use entries 123/125/127, which are placeholder green in every CMAP and set at run time. Where the game draws the gantry is not decoded yet; the on-track placement (centred on the finish line) is illustrative.`));
  }
  renderLightsPreview();

  // Layers section
  const layerList = h('div.trk-layers', LAYERS.map(layerRow));
  panel.append(section('Layers', layerList, { id: 'layers', extra: h('span.trk-sec-n', '11') }));
  for (const [id, sw] of Object.entries({ bg: 'linear-gradient(135deg,#3a6,#a63)', mask: 'linear-gradient(135deg,#fff 0 33%,#ff963c 33% 66%,#3c78ff 66%)', zones: '#ff6b2c', level: '#ff8c3c', surface: 'linear-gradient(135deg,#5cb85c 0 50%,#f2c94c 50%)', sectors: 'linear-gradient(90deg,#e55,#ec4,#4c8,#4ae,#a6e)', walls: 'repeating-linear-gradient(45deg,#ff5a5f 0 3px,transparent 3px 6px)', draw: '#ff5a5f', grid: 'var(--fg-1)', lights: '#f2c94c', lines: 'conic-gradient(#ff6b2c,#45c6e8,#4fd18b,#f2c94c,#a78bfa,#ff6b2c)' })) {
    const el = layerList.querySelector(`.trk-lsw[data-layer="${id}"]`); if (el) el.style.background = sw;
  }

  // Racing lines section
  const lineRows = [];
  const linesBody = h('div.trk-lines', T.paths.map((p) => {
    const k = p.index;
    const sched = T.schedule ? T.schedule.flat().filter((x) => x === k).length : 0;
    const eye = h('button.trk-eye', { type: 'button', disabled: p.empty, 'aria-label': `Show line ${k}`, attrs: { 'aria-pressed': String(S.lineOn[k]) } }, icon(S.lineOn[k] ? 'eye' : 'eyeOff', 14));
    const r = h('div.trk-line', { class: `${p.empty ? 'empty' : ''} ${S.lineOn[k] ? 'on' : ''}`, style: { '--lc': LINE_COLORS[k] } },
      eye, h('span.trk-lchip'), h('span.trk-lname2', `Line ${k}`, k === pitLine ? h('span.trk-tag.pit', 'PIT') : null, p.empty ? h('span.trk-tag', 'empty') : null),
      h('span.trk-lstat.mono', p.empty ? '—' : `${p.points.length} wp · ${formatInt(p.length)} px`),
      h('span.trk-lsched.mono', { attrs: { 'data-tip': `Used in ${sched} of 64 schedule slots (car × lap)` } }, sched ? `${sched}/64` : ''));
    eye.addEventListener('click', (e) => { e.stopPropagation(); S.lineOn[k] = !S.lineOn[k]; eye.setAttribute('aria-pressed', String(S.lineOn[k])); eye.replaceChildren(icon(S.lineOn[k] ? 'eye' : 'eyeOff', 14)); r.classList.toggle('on', S.lineOn[k]); if (S.lineOn[k] && !S.L.lines.on) rowsById.lines.setOn(true); redraw(); });
    if (!p.empty) {
      r.addEventListener('pointerenter', () => { S.hoverLine = k; redraw(); });
      r.addEventListener('pointerleave', () => { S.hoverLine = null; redraw(); });
      r.addEventListener('click', () => setGhostLine(k));
    }
    lineRows[k] = r;
    return r;
  }));
  const allBtn = h('button.trk-mini', { type: 'button', on: { click: (e) => { e.preventDefault(); const any = nonEmpty.some((k) => !S.lineOn[k]); nonEmpty.forEach((k) => { S.lineOn[k] = any; const r = lineRows[k]; r.classList.toggle('on', any); const eye = r.querySelector('.trk-eye'); eye.setAttribute('aria-pressed', String(any)); eye.replaceChildren(icon(any ? 'eye' : 'eyeOff', 14)); }); if (any && !S.L.lines.on) rowsById.lines.setOn(true); redraw(); } } }, 'All / none');
  panel.append(section('Racing lines', h('div', linesBody,
    h('p.trk-hint', `The 8 files are alternative lines the computer cars rotate through lap by lap (schedule below), not one line per car.${pitLine != null ? ' Line 7 runs through the pit lane on every pit track [inferred].' : ''} Click a line to drive the ghost car on it.`)), { id: 'lines', extra: allBtn }));

  // Ghost car section
  const ghostSel = h('select.select.trk-sel', { 'aria-label': 'Line for the ghost car' }, nonEmpty.map((k) => h('option', { value: String(k), selected: k === S.ghost.line }, `Line ${k}${k === pitLine ? ' (pit)' : ''}`)));
  ghostSel.addEventListener('change', () => setGhostLine(Number(ghostSel.value)));
  const liverySel = h('select.select.trk-sel', { 'aria-label': 'Livery' }, LIVERIES.map((l, i) => h('option', { value: String(i) }, `${i + 1} · ${l}`)));
  liverySel.addEventListener('change', () => { S.ghost.livery = Number(liverySel.value); updateProbe(); });
  const playBtn = button({ icon: 'play', label: 'Drive', size: 'sm', variant: 'accent', onClick: () => toggleGhost() });
  const followBtn = button({ label: 'Follow', size: 'sm', variant: 'subtle', pressed: false, title: 'Keep the ghost car centred (zooms to 3× if fitted)', onClick: () => { S.follow = !S.follow; followBtn.setPressed(S.follow); if (S.follow && stage.view.zoom < 2) stage.zoomTo(3); if (S.follow && !S.ghost.playing) toggleGhost(true); } });
  const multSeg = createSegmented({ items: [0.5, 1, 2, 4].map((v) => ({ value: v, label: `${v}×` })), value: 1, onChange: (v) => { S.ghost.mult = v; } });
  panel.append(section('Ghost car', h('div.trk-ghost',
    h('div.trk-oprow', playBtn, ghostSel, liverySel),
    h('div.trk-oprow', h('span.dim', 'Speed'), multSeg.el, followBtn),
    h('p.trk-hint', 'A visualisation of the path data, not a physics simulation: the car slides along the line at each waypoint’s target speed % of a nominal top speed (real top speed depends on upgrades), with the sprite, bank, level and mask rules the game would use at each spot. Space = drive / pause.')), { id: 'ghost', open: true }));

  // Schedule section
  if (T.schedule) {
    const tbl = h('table.trk-sched', h('thead', h('tr', h('th', h('span.dim', 'car \\ lap')), Array.from({ length: 8 }, (_, l) => h('th.mono', String(l))))),
      h('tbody', T.schedule.map((rowv, c) => h('tr',
        h('th.mono', { on: { pointerenter: () => { S.hoverLines = new Set(rowv); redraw(); }, pointerleave: () => { S.hoverLines = null; redraw(); } }, attrs: { 'data-tip': `Car slot ${c}: lines ${[...new Set(rowv)].join(', ')}` } }, String(c)),
        rowv.map((ln, l) => {
          const empty = T.paths[ln].empty;
          return h('td.mono', { class: empty ? 'empty' : '', style: { '--lc': LINE_COLORS[ln] }, tabindex: '-1',
            attrs: { 'data-tip': empty ? `Line ${ln} is an empty file: the car hits the terminator at once and takes the next lap’s line [inferred]` : `Car ${c}, lap ${l} (mod 8) → line ${ln}. Click to drive it.` },
            on: { pointerenter: () => { S.hoverLine = empty ? null : ln; redraw(); }, pointerleave: () => { S.hoverLine = null; redraw(); }, click: () => { if (!empty) setGhostLine(ln, 0, true); } } }, String(ln));
        })))));
    panel.append(section('Line schedule', h('div', tbl, h('p.trk-hint', 'NITRO.EXE 0x80550: line = schedule[car slot][lap mod 8], picked each time a car wraps past the last waypoint. Hover a row or cell to highlight its lines.')), { id: 'sched' }));
  }

  // Motion rosettes
  const slots = [0, ...T.facts.zones.filter((v) => v >= 1 && v <= 7)];
  const roseBody = h('div.trk-roses');
  panel.append(section('Motion tables', h('div', roseBody, h('p.trk-hint', 'MOTION/*.GRD: 32 heading vectors per slot; DATA layer 0 picks the slot. Grey = DEFAULT for comparison, accent = heading 0. Hover to see where a slot applies.')), { id: 'motion' }));
  Promise.all(slots.map(async (s) => ({ s, file: T.motionFiles[s], grd: await M.grd(ctx, T.motionFiles[s]).catch(() => null) })).concat([M.grd(ctx, 'MOTION/DEFAULT.GRD').then((d) => ({ def: d }))]))
    .then((res) => {
      if (ctx.disposed) return;
      const def = res.pop().def;
      roseBody.replaceChildren(...res.map(({ s, file, grd }) => {
        const c = h('canvas.trk-rose'); drawRose(c, grd, def);
        const el = h('div.trk-rosebox', { tabindex: '0' }, c, h('div.trk-rose-l', h('b', `slot ${s}`), h('span.mono', file.replace('MOTION/', '')), h('span.dim', grd ? (grd.rotationDeg ? `${grd.rotationDeg > 0 ? '+' : ''}${grd.rotationDeg}°` : 'default') : 'missing')));
        const on = () => { if (s) { setFocus('zones', new Set([s])); S.peek = S.L.zones.on ? null : 'zones'; } redraw(); };
        const off = () => { setFocus('zones', null); S.peek = null; redraw(); };
        el.addEventListener('pointerenter', on); el.addEventListener('pointerleave', off); el.addEventListener('focus', on); el.addEventListener('blur', off);
        return el;
      }));
    });
  function drawRose(c, grd, def) {
    const s = 96, dpr = devicePixelRatio || 1; c.width = s * dpr; c.height = s * dpr; c.style.width = `${s}px`; c.style.height = `${s}px`;
    const g = c.getContext('2d'); g.scale(dpr, dpr);
    const cx = s / 2, r = s / 2 - 8;
    g.strokeStyle = 'rgba(128,128,128,.25)'; g.beginPath(); g.arc(cx, cx, r, 0, Math.PI * 2); g.stroke();
    const vecs = (d, col, w, hl) => d?.vectors.forEach((v, i) => { g.strokeStyle = i === 0 && hl ? '#ff6b2c' : col; g.lineWidth = i === 0 && hl ? 2 : w; g.beginPath(); g.moveTo(cx, cx); g.lineTo(cx + v.x * r, cx + v.y * r); g.stroke(); });
    if (grd && grd.rotationDeg) vecs(def, 'rgba(128,128,128,.35)', 1, false);
    vecs(grd, 'rgba(69,198,232,.9)', 1.2, true);
    g.fillStyle = 'rgba(128,128,128,.8)'; g.font = '9px ui-monospace, monospace'; g.textAlign = 'center';
    g.fillText('0', cx, s - 1); g.fillText('16', cx, 8);
  }

  // ------------------------------------------------------------------ ghost car
  let ghostRaf = 0, lastT = 0;
  const NOMINAL = 140; // px per second at 100 % (nominal, see hint)
  function ghostPath() { return T.paths[S.ghost.line]?.points || []; }
  function setGhostLine(k, startWp = 0, play = true) {
    if (T.paths[k]?.empty) return;
    S.ghost.line = k; ghostSel.value = String(k);
    const pts = ghostPath();
    S.ghost.wp = (startWp + 1) % pts.length;
    S.ghost.pos = { x: pts[startWp].x, y: pts[startWp].y };
    S.ghost.s = 1; S.ghost.v = pts[startWp].speed;
    S.ghost.level = sample(2, pts[startWp].x, pts[startWp].y) === 0 ? 0 : 1;
    const nx = pts[S.ghost.wp];
    S.ghost.heading = headingFromVector(nx.x - S.ghost.pos.x, nx.y - S.ghost.pos.y);
    if (!S.lineOn[k]) { S.lineOn[k] = true; lineRows[k]?.classList.add('on'); }
    if (play && !S.ghost.playing) toggleGhost(true); else stepGhost(0);
  }
  function toggleGhost(force) {
    const v = force ?? !S.ghost.playing;
    if (v && !S.ghost.pos) { setGhostLine(S.ghost.line, 0, false); }
    S.ghost.playing = v;
    playBtn.replaceChildren(icon(v ? 'pause' : 'play', 14), h('span', v ? 'Pause' : 'Drive'));
    ghostHud.hidden = !S.ghost.pos;
    if (v) { lastT = performance.now(); sprReady.then(() => { if (!ghostRaf && S.ghost.playing) ghostRaf = requestAnimationFrame(tick); }); }
    else { cancelAnimationFrame(ghostRaf); ghostRaf = 0; }
  }
  function tick(t) {
    ghostRaf = 0;
    if (ctx.disposed || !S.ghost.playing) return;
    const dt = Math.min(0.05, (t - lastT) / 1000); lastT = t;
    stepGhost(dt);
    ghostRaf = requestAnimationFrame(tick);
  }
  function stepGhost(dt) {
    const G = S.ghost, pts = ghostPath();
    if (!pts.length || !G.pos) return;
    let target = pts[G.wp];
    G.v += (target.speed - G.v) * Math.min(1, dt * 2.5);
    let move = (G.v / 100) * NOMINAL * G.mult * dt;
    let guard = 0;
    while (move > 0 && guard++ < 64) {
      const dx = target.x - G.pos.x, dy = target.y - G.pos.y, d = Math.hypot(dx, dy);
      if (d <= move) { G.pos = { x: target.x, y: target.y }; move -= d; G.wp = (G.wp + 1) % pts.length; target = pts[G.wp]; }
      else { G.pos = { x: G.pos.x + (dx / d) * move, y: G.pos.y + (dy / d) * move }; move = 0; }
    }
    // heading: turn towards the target one step at a time (the sprite has 32 headings)
    const want = headingFromVector(target.x - G.pos.x, target.y - G.pos.y);
    G.turnAcc = (G.turnAcc || 0) + dt;
    if (want !== G.heading && G.turnAcc > 0.03) { const diff = ((want - G.heading + 48) % 32) - 16; G.heading = (G.heading + Math.sign(diff) + 32) % 32; G.turnAcc = 0; }
    const x = Math.round(G.pos.x), y = Math.round(G.pos.y);
    const l2 = sample(2, x, y);
    if (l2 !== 3) G.level = l2 === 0 ? 0 : 1;
    G.info = carAt(x, y, G.heading, G.livery, { level: G.level ? 1 : 0, key: 'ghost' });
    if (S.follow) stage.panTo(G.pos.x, G.pos.y);
    const surf = sample(1, x, y);
    const sname = surf >= 1 && surf <= 15 ? T.surfaceTable[surf].name : describeValue(1, surf).label;
    ghostHud.hidden = false;
    ghostHud.replaceChildren(
      h('span.trk-gh-dot', { style: { background: LINE_COLORS[G.line] } }),
      h('b', `Line ${G.line}`), h('span.mono', `→ wp ${G.wp}/${pts.length}`), h('span.mono', `target ${target.speed}%`),
      h('span.mono', `h${G.heading}`), h('span', G.level ? 'upper' : 'ground'), h('span.dim', sname),
      G.info ? h('span.dim.mono', G.info.pf.label) : null,
      h('span.trk-gh-note', 'path-data visualisation · not physics'));
    redraw();
  }

  // ------------------------------------------------------------------ keys, actions, export
  function toggleLayer(id) { rowsById[id].setOn(!S.L[id].on); }
  const keymap = {};
  for (const d of LAYERS) if (d.key) keymap[d.key] = { fn: () => toggleLayer(d.id), desc: `Track: toggle ${d.name.toLowerCase()}` };
  Object.assign(keymap, {
    Space: { fn: () => toggleGhost(), desc: 'Track: drive / pause the ghost car' },
    Escape: { fn: () => { if (peekEl) { togglePeek(); return; } if (!S.pin) return false; S.pin = null; updateProbe(); redraw(); }, desc: 'Track: unpin the probe' },
    e: { fn: () => exportComposite(2), desc: 'Track: export composite PNG (2×)' },
    p: { fn: () => togglePeek(), desc: 'Track: peek at the loading screen' },
    'shift+e': { fn: () => exportComposite(1) },
  });
  ctx.keys(keymap);

  let peekEl = null;
  async function togglePeek() {
    if (peekEl) { const el = peekEl; peekEl = null; el.classList.remove('in'); setTimeout(() => el.remove(), 180); return; }
    const el = peekEl = h('div.trk-peek', { on: { click: () => togglePeek() } }, h('div.trk-peek-card', h('div.skel.skel-fill')));
    main.append(el);
    requestAnimationFrame(() => el.classList.add('in'));
    try {
      const img = await M.preview(ctx, n);
      if (peekEl !== el) return;
      const c = h('canvas.pixelated'); c.width = img.width; c.height = img.height;
      c.getContext('2d').putImageData(ctx.ui.indexedToImageData(img.pixels, img.width, img.height, img.palette), 0, 0);
      el.firstChild.replaceChildren(c, h('div.trk-peek-cap', h('span.mono', `PICTURES/PRE${T.id}.LB_`), h('span.dim', 'loading / track-select screen · P or click to close')));
    } catch (e) { el.firstChild.replaceChildren(h('div.trk-peek-cap', String(e.message || e))); }
  }

  function exportComposite(scale = 2) {
    const c = document.createElement('canvas'); c.width = W * scale; c.height = H * scale;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    if (S.L.bg.on) g.drawImage(stage.source, 0, 0, c.width, c.height); else { g.fillStyle = surround(); g.fillRect(0, 0, c.width, c.height); }
    const view = { zoom: scale, toScreen: (x, y) => [x * scale, y * scale], toImage: (x, y) => [x / scale, y / scale] };
    paint(g, view, { exporting: true });
    ctx.ui.download(c, `TRACK${T.id}-${(T.name || '').replace(/\W+/g, '')}-composite@${scale}x.png`);
    ctx.toast(`Exported composite (${c.width}×${c.height})`, { timeout: 1800 });
  }
  ctx.setActions([
    openFull ? h('a.btn.btn-subtle.btn-sm', { href: openFull, attrs: { 'data-tip': 'Open the full track page (all layers, schedule, inspector)' } }, ctx.ui.icon('layers', 14), h('span', `Track ${T.id} · ${T.name}`)) : null,
    button({ icon: 'image', size: 'sm', title: 'Peek at the loading screen PRE' + T.id + ' (P)', onClick: () => togglePeek() }),
    button({ icon: 'download', label: 'Composite PNG', size: 'sm', variant: 'subtle', title: 'Export the visible layers as PNG at 2× (E; ⇧E or ⇧-click = 1×)', onClick: (e) => exportComposite(e.shiftKey ? 1 : 2) }),
  ]);
  stage.el.focus({ preventScroll: true });

  return () => {
    cancelAnimationFrame(ghostRaf); cancelAnimationFrame(probeRaf);
    removeOverlay(); stage.dispose();
  };
}
