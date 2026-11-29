// Car sprites the way NITRO.EXE picks and blits them (docs/findings/tracks.md §3, §4 layer 0; exe.md §4.1, §3 tint).

export const CARDD_PER_LIVERY = 269;

/**
 * Race palette for sprites: track CMAP with entries 128..191 multiplied by the track's R/G/B % (clamped) and
 * 192..255 = that range scaled by shade % (function 0x23b5c, exe.md §3). Track art itself uses 0..127.
 */
export function racePalette(cmap, tint) {
  const p = new Uint8Array(cmap);
  if (!tint) return p;
  const k = [tint.r, tint.g, tint.b];
  for (let i = 128; i < 192; i++) {
    for (let c = 0; c < 3; c++) {
      const v = Math.min(252, Math.round((cmap[i * 3 + c] * k[c]) / 100));
      p[i * 3 + c] = v;
      p[(i + 64) * 3 + c] = Math.round((v * tint.shade) / 100);
    }
  }
  return p;
}

/** Which frame the game shows for a car (handler 0x10517). Returns { frame, mirror, source: 'cardd'|'carnn', label }. */
export function pickFrame({ heading, zone = 0, x = 0, y = 0, livery = 0, carnn = null }) {
  const h = heading & 31;
  if (zone >= 1 && zone <= 15 && carnn) {
    const V = Math.floor(carnn.frames.length / 256);
    if (zone - 1 < V) return { frame: livery * V * 32 + (zone - 1) * 32 + h, mirror: false, source: 'carnn', label: `CARnn bank ${zone - 1}, frame ${livery * V * 32 + (zone - 1) * 32 + h}` };
  }
  const base = livery * CARDD_PER_LIVERY;
  if (zone === 0x10 || zone === 0x11) {
    const alt = ((x & 8) ^ (y & 8)) ? 32 : 0;
    const f = base + (zone === 0x10 ? 0x8d : 0xcd) + h + alt;
    return { frame: f, mirror: false, source: 'cardd', label: `CARDD ${zone === 0x10 ? '0x8D' : '0xCD'}+h${alt ? '+32' : ''} (bounce)` };
  }
  if (h <= 16) return { frame: base + 0x7c + h, mirror: false, source: 'cardd', label: `CARDD 0x7C+${h}` };
  return { frame: base + 0x7c + (32 - h), mirror: true, source: 'cardd', label: `CARDD 0x7C+${32 - h} mirrored` };
}

const canvasPool = new Map();
function scratch(w, h, key) {
  let c = canvasPool.get(key);
  if (!c) { c = document.createElement('canvas'); canvasPool.set(key, c); }
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return c;
}

/**
 * Blit one sprite frame at track position (px, py) with the car blitter's mask rules (0x12c1d ground / 0x12c88 upper):
 *   ground: 0 draw · 1..127 except 32 → colour+64 · 32, 128..255 hidden
 *   upper : 0 draw · 1..127 (incl. 32) → colour+64 · 128..254 draw · 255 hidden
 * Returns { canvas, x0, y0, w, h, hidden, shaded } (canvas is sprite-sized; reuse `key` for scratch canvases).
 */
export function blitCar(frameObj, { mirror = false, px, py, upper = false, mask = null, palette, useMask = true, key = 'car', outCanvas = null }) {
  const { width: w, height: h, hotX, hotY, pixels } = frameObj;
  const x0 = Math.round(px) - (mirror ? w - 1 - hotX : hotX), y0 = Math.round(py) - hotY;
  const c = outCanvas || scratch(w, h, key);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const out = new Uint32Array(img.data.buffer);
  let hidden = 0, shaded = 0, total = 0;
  for (let y = 0; y < h; y++) {
    const ty = y0 + y;
    for (let x = 0; x < w; x++) {
      let ci = pixels[y * w + (mirror ? w - 1 - x : x)];
      if (!ci) continue;
      total++;
      const tx = x0 + x;
      if (useMask && mask && tx >= 0 && ty >= 0 && tx < 640 && ty < 480) {
        const m = mask[ty * 640 + tx];
        if (m) {
          if (upper) {
            if (m === 255) { hidden++; continue; }
            if (m < 128) { ci = (ci + 64) & 255; shaded++; }
          } else {
            if (m >= 128 || m === 32) { hidden++; continue; }
            ci = (ci + 64) & 255; shaded++;
          }
        }
      }
      out[y * w + x] = 0xff000000 | (palette[ci * 3 + 2] << 16) | (palette[ci * 3 + 1] << 8) | palette[ci * 3];
    }
  }
  g.putImageData(img, 0, 0);
  return { canvas: c, x0, y0, w, h, hidden, shaded, total };
}

/** Heading 0..31 from a direction (DEFAULT.GRD convention: 0 = down, 8 = left, 16 = up, 24 = right). */
export function headingFromVector(dx, dy) {
  const a = Math.atan2(-dx, dy); // 0 at (0,1), increasing towards (-1,0)
  return ((Math.round((a * 16) / Math.PI) % 32) + 32) % 32;
}
