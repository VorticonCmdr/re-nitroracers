// Grid-card thumbnails: representative frames in the right palette, composed on a 4:3 canvas at an
// integer scale so cards stay crisp (the card renders ≤200 px thumbnails pixelated).
import { ZONES } from '../../formats/collision.js';
import { loadSpriteSet, loadPalette, lutFor, frameCanvas, loadFont, loadCollision, hotspotUnion } from './shared.js';

/** Lay canvases out in rows (array of arrays) centred on a 4:3 canvas. */
function compose(rows, { gap = 4 } = {}) {
  const rw = rows.map((r) => r.reduce((a, c) => a + c.width, 0) + gap * (r.length - 1));
  const rh = rows.map((r) => Math.max(...r.map((c) => c.height)));
  const cw = Math.max(...rw), ch = rh.reduce((a, b) => a + b, 0) + gap * (rows.length - 1);
  let W = 160, H = 120, s;
  if (cw <= 144 && ch <= 104) s = Math.max(1, Math.floor(Math.min(144 / cw, 104 / ch)));
  else { s = 1; W = Math.ceil(Math.max(cw * 1.1, ch * 1.1 * 4 / 3)); H = Math.ceil(W * 3 / 4); }
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d'); g.imageSmoothingEnabled = false;
  let y = Math.round((H - ch * s) / 2);
  rows.forEach((r, i) => {
    let x = Math.round((W - rw[i] * s) / 2);
    for (const c of r) { g.drawImage(c, x, y + Math.round((rh[i] - c.height) * s / 2), c.width * s, c.height * s); x += (c.width + gap) * s; }
    y += (rh[i] + gap) * s;
  });
  return out;
}

export async function spriteThumbnail(asset, ctx) {
  const set = await loadSpriteSet(ctx, asset);
  const { frames, meta, groups } = set;
  const pal = await loadPalette(ctx, meta.defaultPalettePath);
  const lut = lutFor(pal, 0);
  const fc = (i) => frameCanvas(frames[Math.min(i, frames.length - 1)], lut);
  const name = meta.name;
  if (meta.category === 'cars') {
    // 4 liveries at a 3/4 heading, from the "normal driving" set (CARDD) or the first tilt variant (CARnn)
    const per = meta.frameGrouping.perLivery;
    const base = name === 'CARDD' ? 124 : 0;
    return compose([[0, 1, 3, 5].map((l) => fc(l * per + base + 3)), [2, 4, 6, 7].map((l) => fc(l * per + base + 13))]);
  }
  if (meta.category === 'crowd') {
    // the largest objects of the set, first frame each
    const anims = groups.filter((g) => g.count > 0).map((g) => ({ g, a: frames[g.start].width * frames[g.start].height })).sort((a, b) => b.a - a.a).slice(0, 4);
    const pick = anims.map((x) => fc(x.g.start));
    return compose(pick.length > 2 ? [pick.slice(0, 2), pick.slice(2)] : [pick]);
  }
  if (name === 'PICKUPS') return compose([[fc(8), fc(12), fc(32), fc(36)]]);
  if (name === 'PITMEN') return compose([groups.slice(0, 5).map((g) => fc(g.start))]);
  if (meta.category === 'shop-ui') return compose([[fc(12)], [fc(0), fc(1)]]);
  if (name === 'NAMES') return compose([[fc(0), fc(3)]]);
  if (name === 'RACEP') return compose([[fc(0), fc(1), fc(2), fc(3)]]);
  if (name === 'CONTROL') return compose([[fc(0)], [fc(5)]]);
  if (name === 'HANDLING') return compose([[fc(1)], [fc(4)]]);
  return compose([[fc(0)]]);
}

// ------------------------------------------------------------------ fonts

export const FONT_SAMPLE = { MENU: 'MENU', INFO: 'INFO 0123', INGAME: '!  @', SHOP: 'SHOP £99', STANDARD: 'STANDARD' };

export async function fontThumbnail(asset, ctx) {
  const font = await loadFont(ctx, asset);
  const { renderText } = await import('../../formats/font.js');
  const { presetsFor } = await import('./font-colours.js');
  const p = presetsFor(asset.base, font)[0];
  const colours = await p.build(ctx);
  const lines = asset.base === 'INGAME' ? ['!@', 'NITRO 123'] : [FONT_SAMPLE[asset.base] || asset.base, 'ABC 123'];
  const rows = lines.map((t) => {
    const r = renderText(font, t, colours, { upperCase: false });
    const c = document.createElement('canvas'); c.width = r.width; c.height = r.height;
    c.getContext('2d').putImageData(new ImageData(r.rgba, r.width, r.height), 0, 0);
    return [c];
  });
  return compose(rows, { gap: 2 });
}

// ------------------------------------------------------------------ collision masks

// CAR2CAR zone value -> colour: 1 = side (cyan), 2 = front (green), 3 = rear (red). Names: collision.js ZONES.
export const ZONE_RGB = [null, [69, 198, 232], [79, 209, 139], [255, 90, 95]];
export const ZONE_NAMES = ZONES;

export function maskCanvas(m) {
  const c = document.createElement('canvas'); c.width = m.width; c.height = m.height;
  const g = c.getContext('2d'); const d = g.createImageData(m.width, m.height);
  for (let i = 0; i < m.zones.length; i++) { const z = ZONE_RGB[m.zones[i]]; if (!z) continue; d.data[i * 4] = z[0]; d.data[i * 4 + 1] = z[1]; d.data[i * 4 + 2] = z[2]; d.data[i * 4 + 3] = 255; }
  g.putImageData(d, 0, 0);
  return c;
}

export async function collisionThumbnail(asset, ctx) {
  const col = await loadCollision(ctx);
  if (!col) return null;
  const W = 240, H = 180, out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d'); g.imageSmoothingEnabled = false;
  const u = hotspotUnion(col.frames);
  const R = 62;
  for (let k = 0; k < 32; k += 2) {
    const m = col.frames[k], a = (k * 11.25 + 90) * Math.PI / 180;
    const cx = W / 2 + Math.cos(a) * R, cy = H / 2 + Math.sin(a) * R * 0.92;
    g.drawImage(maskCanvas(m), Math.round(cx - m.hotX), Math.round(cy - m.hotY));
  }
  const m0 = col.frames[4];
  g.drawImage(maskCanvas(m0), Math.round(W / 2 - m0.hotX * 2), Math.round(H / 2 - m0.hotY * 2), m0.width * 2, m0.height * 2);
  void u;
  return out;
}
