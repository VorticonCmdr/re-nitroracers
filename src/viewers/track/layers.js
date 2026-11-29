// Layer styling and rasterisation: DATA layers (160x120 cells of 4x4 px) and the mask become 640x480 RGBA
// overlay canvases, built once per (layer, focus) and drawn scaled by the stage overlay.
import { describeValue } from '../../formats/trackdata.js';

const W = 640, H = 480, GW = 160, GH = 120;
const hex = (v) => '0x' + v.toString(16).toUpperCase().padStart(2, '0');

const SURF_RGB = {
  1: [92, 184, 92], 2: [156, 166, 70], 3: [232, 192, 110], 4: [164, 112, 62], 5: [226, 238, 255], 6: [150, 158, 186], 7: [70, 200, 230],
  8: [128, 134, 146], 9: [104, 132, 176], 10: [186, 144, 228], 11: [160, 136, 112], 12: [150, 255, 60], 13: [170, 200, 255], 14: [255, 100, 180], 15: [120, 240, 255],
};
const ZONE_RGB = { 1: [255, 107, 44], 2: [242, 201, 76], 3: [79, 209, 139], 4: [69, 198, 232] };

/** Style for (layerKey, value): { rgb, a, pattern } or null (transparent). pattern: solid|hatch|hatch2|dots|checker */
export function styleFor(key, v, meta = {}) {
  switch (key) {
    case 'surface':
      if (v >= 1 && v <= 15) return { rgb: SURF_RGB[v], a: v === 8 ? 0.2 : 0.46, pattern: v === 3 || v === 12 ? 'dots' : 'solid' };
      if (v >= 0x80 && v <= 0x83) return { rgb: [167, 139, 250], a: 0.75, pattern: 'hatch' };
      if (v === 0x84) return { rgb: [196, 178, 255], a: 0.55, pattern: 'dots' };
      if (v >= 0xf6 && v <= 0xfe) return { rgb: [242, 201, 76], a: 0.85, pattern: 'solid' };
      if (v === 0xff) return { rgb: [255, 255, 255], a: 0.95, pattern: 'checker' };
      return null;
    case 'walls':
      if (v === 3) return { rgb: [255, 90, 95], a: 0.42, pattern: 'hatch' };
      if (v === 1) return { rgb: [69, 198, 232], a: 0.7, pattern: 'hatch' };
      if (v === 2) return { rgb: [255, 150, 60], a: 0.7, pattern: 'hatch' };
      if (v >= 4 && v <= 7) return { rgb: [255, 80, 220], a: 0.8, pattern: 'hatch2' };
      if (v >= 8 && v <= 0x0f) return { rgb: v < 0x0c ? [167, 139, 250] : [120, 96, 236], a: 0.85, pattern: 'dots' };
      if (v === 0x3c || v === 0x3d) return { rgb: [242, 201, 76], a: 0.8, pattern: 'hatch2' };
      return null;
    case 'sectors': {
      if (v === 0 || v === 0x10) return { rgb: [236, 238, 241], a: v === 0x10 ? 0.45 : 0.22, pattern: 'dots' };
      if (v >= 0x11 && v <= 0x3b) {
        const n = Math.max(1, meta.sectorCount || 13), k = v - 0x11;
        return { rgb: hsl((k / n) * 300 + 10, 0.75, 0.55), a: 0.4, pattern: 'solid' };
      }
      return null;
    }
    case 'level':
      if (v === 0) return null;
      if (v === 3) return { rgb: [69, 198, 232], a: 0.55, pattern: 'hatch' };
      return { rgb: [255, 140, 60], a: 0.5, pattern: 'solid' };
    case 'zones':
      if (!v) return null;
      if (ZONE_RGB[v]) return { rgb: ZONE_RGB[v], a: 0.55, pattern: 'solid' };
      if (v === 0x10) return { rgb: [232, 192, 110], a: 0.6, pattern: 'checker' };
      if (v === 0x11) return { rgb: [196, 140, 90], a: 0.6, pattern: 'checker' };
      return { rgb: [255, 0, 255], a: 0.6, pattern: 'solid' };
    case 'draw':
      if (v === 1) return { rgb: [255, 90, 95], a: 0.6, pattern: 'hatch' };
      return null;
    default: return null;
  }
}

function hsl(h, s, l) {
  const f = (n) => { const k = (n + h / 30) % 12; const a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}
export const rgbCss = (rgb, a = 1) => `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]} / ${a})`;

/** Human legend label for (layerKey, value) with EXE surface numbers when known. */
export function labelFor(key, v, surfaceTable) {
  if (key === 'surface' && v >= 1 && v <= 15 && surfaceTable?.[v]) {
    const s = surfaceTable[v];
    return { label: s.name, detail: `top speed ${s.p[3]}%${s.p[2] ? ' · off-road flag' : ''}`, confidence: s.confidence, code: hex(v) };
  }
  const layer = { surface: 1, walls: 3, sectors: 3, level: 2, zones: 0, draw: 4 }[key];
  const d = describeValue(layer, v);
  let label = d.label;
  if (key === 'surface' && v >= 0xf6 && v <= 0xfe) label = `checkpoint ${v - 0xf5}`;
  if (key === 'surface' && v === 0xff) label = 'start / finish line';
  if (key === 'sectors' && v >= 0x11) label = `lap sector ${v - 0x11}`;
  return { label, confidence: d.confidence, code: hex(v) };
}

export const LAYER_OF = { surface: 1, walls: 3, sectors: 3, level: 2, zones: 0, draw: 4 };

/** Which values of a raw layer belong to a virtual layer (walls vs sectors share layer 3). */
export function belongs(key, v) {
  if (key === 'walls') return (v >= 1 && v <= 0x0f) || v === 0x3c || v === 0x3d;
  if (key === 'sectors') return v === 0 || (v >= 0x10 && v <= 0x3b);
  return true;
}

/**
 * Rasterise a DATA layer to a 640x480 canvas. focus: Set of values to emphasise (others faded) or null.
 * Cell borders are drawn where the neighbouring cell has a different value.
 */
export function rasterLayer(cells, key, { focus = null, meta = {} } = {}) {
  const styles = new Map();
  const st = (v) => { if (!styles.has(v)) styles.set(v, belongs(key, v) ? styleFor(key, v, meta) : null); return styles.get(v); };
  const img = new ImageData(W, H);
  const out = new Uint32Array(img.data.buffer);
  for (let cy = 0; cy < GH; cy++) {
    for (let cx = 0; cx < GW; cx++) {
      const v = cells[cy * GW + cx];
      const s = st(v);
      if (!s) continue;
      const dim = focus && !focus.has(v) ? 0.12 : 1;
      const [r, g, b] = s.rgb;
      const L = cx > 0 ? cells[cy * GW + cx - 1] !== v : true, R = cx < GW - 1 ? cells[cy * GW + cx + 1] !== v : true;
      const T = cy > 0 ? cells[(cy - 1) * GW + cx] !== v : true, B = cy < GH - 1 ? cells[(cy + 1) * GW + cx] !== v : true;
      for (let py = 0; py < 4; py++) {
        const y = cy * 4 + py;
        for (let px = 0; px < 4; px++) {
          const x = cx * 4 + px;
          let a = s.a, rr = r, gg = g, bb = b;
          const edge = (px === 0 && L) || (px === 3 && R) || (py === 0 && T) || (py === 3 && B);
          switch (s.pattern) {
            case 'hatch': if (((x + y) & 7) < 3) a = Math.min(1, a * 1.7); else a *= 0.35; break;
            case 'hatch2': if (((x - y) & 7) < 3) a = Math.min(1, a * 1.6); else a *= 0.25; break;
            case 'dots': if ((x & 3) === 1 && (y & 3) === 1) a = Math.min(1, a * 2); else a *= 0.45; break;
            case 'checker': if (((x >> 1) ^ (y >> 1)) & 1) { rr = 20; gg = 20; bb = 24; } break;
            default: break;
          }
          if (edge && s.pattern !== 'checker') a = Math.min(1, a + 0.35);
          a *= dim;
          out[y * W + x] = ((Math.round(a * 255) & 255) << 24) | (bb << 16) | (gg << 8) | rr;
        }
      }
    }
  }
  return toCanvas(img);
}

/** Mask, false colour: 0 clear · shadow (1..127 ≠ 32) · 32 under-bridge · 254 upper-level scenery · 255 foreground. */
export const MASK_STYLE = {
  shadow: { rgb: [120, 70, 200], a: 0.55, label: 'shadow: car colours +64', values: '1..127' },
  32: { rgb: [60, 120, 255], a: 0.7, label: 'under bridge: hides ground cars, shades upper', values: '32' },
  254: { rgb: [255, 150, 60], a: 0.7, label: 'upper scenery: hides ground cars', values: '≥128' },
  255: { rgb: [255, 255, 255], a: 0.78, label: 'foreground: always over cars', values: '255' },
};
export const maskClass = (m) => (m === 0 ? null : m === 255 ? 255 : m >= 128 ? 254 : m === 32 ? 32 : 'shadow');

export function rasterMask(pixels, { focus = null } = {}) {
  const img = new ImageData(W, H);
  const out = new Uint32Array(img.data.buffer);
  const lut = {};
  for (const k of Object.keys(MASK_STYLE)) {
    const s = MASK_STYLE[k];
    const dim = focus && !focus.has(k === 'shadow' ? 'shadow' : Number(k)) ? 0.1 : 1;
    lut[k] = ((Math.round(s.a * dim * 255)) << 24) | (s.rgb[2] << 16) | (s.rgb[1] << 8) | s.rgb[0];
  }
  for (let i = 0; i < pixels.length; i++) { const c = maskClass(pixels[i]); if (c != null) out[i] = lut[c]; }
  return toCanvas(img);
}

/** "What covers the cars": background kept where the mask hides ground-level cars, the rest dimmed to grey. */
export function rasterCutout(bg, pixels) {
  const img = new ImageData(W, H);
  const out = new Uint32Array(img.data.buffer);
  const p = bg.palette;
  for (let i = 0; i < pixels.length; i++) {
    const ci = bg.pixels[i], m = pixels[i];
    let r = p[ci * 3], g = p[ci * 3 + 1], b = p[ci * 3 + 2];
    if (m === 255) { /* as is */ } else if (m >= 128) { r = (r + 255) >> 1; g = (g + 150) >> 1; b = b >> 1; } else if (m === 32) { r >>= 1; g = (g + 120) >> 1; b = (b + 255) >> 1; } else {
      const y = (r * 0.3 + g * 0.59 + b * 0.11) * (m ? 0.18 : 0.28) + 8; r = g = b = y;
    }
    out[i] = 0xff000000 | (b << 16) | (g << 8) | r;
  }
  return toCanvas(img);
}

function toCanvas(img) {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d').putImageData(img, 0, 0);
  return c;
}

/** Representative label cell (closest to the centroid among the value's cells) per value. -> Map(value -> {x, y} px) */
export function labelPoints(cells, pred) {
  const acc = new Map();
  for (let i = 0; i < cells.length; i++) {
    const v = cells[i];
    if (!pred(v)) continue;
    let a = acc.get(v);
    if (!a) acc.set(v, (a = { sx: 0, sy: 0, n: 0, idx: [] }));
    a.sx += i % GW; a.sy += (i / GW) | 0; a.n++; a.idx.push(i);
  }
  const out = new Map();
  for (const [v, a] of acc) {
    const mx = a.sx / a.n, my = a.sy / a.n;
    let best = a.idx[0], bd = Infinity;
    for (const i of a.idx) { const d = (i % GW - mx) ** 2 + (((i / GW) | 0) - my) ** 2; if (d < bd) { bd = d; best = i; } }
    out.set(v, { x: (best % GW) * 4 + 2, y: ((best / GW) | 0) * 4 + 2, count: a.n });
  }
  return out;
}

/** Bounding box (px) of all cells matching pred, or null. */
export function cellBBox(cells, pred) {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let i = 0; i < cells.length; i++) if (pred(cells[i])) { const x = i % GW, y = (i / GW) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x0: x0 * 4, y0: y0 * 4, x1: x1 * 4 + 4, y1: y1 * 4 + 4 };
}

/** 8 distinct racing-line colours. */
export const LINE_COLORS = ['#ff6b2c', '#45c6e8', '#4fd18b', '#f2c94c', '#a78bfa', '#ff5aa5', '#9be15d', '#ffffff'];
/** Target speed % -> colour (slow red → amber → green at 100+). */
export function speedColor(s) {
  const t = Math.max(0, Math.min(1, (s - 20) / 80));
  const [r, g, b] = hsl(t * 125, 0.85, 0.55);
  return `rgb(${r} ${g} ${b})`;
}
