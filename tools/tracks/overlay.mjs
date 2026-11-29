// Render DATA layers / mask / paths over a track background for visual analysis.
// Usage: node tools/tracks/overlay.mjs <track 1..30> [outDir=extracted/png/overlay]
import fs from 'node:fs'; import path from 'node:path';
import { decompress } from '../../src/formats/lz.js';
import { decodeIFF } from '../../src/formats/iff.js';
import { indexedToRGBA } from '../../src/formats/image.js';
import { writePNG } from './png.mjs';
const t = +process.argv[2], nn = String(t).padStart(2, '0');
const out = process.argv[3] || 'extracted/png/overlay'; fs.mkdirSync(out, { recursive: true });
const rd = (p) => decompress(new Uint8Array(fs.readFileSync('game/NITRO/' + p)));
const bg = decodeIFF(rd(`TRACKS/TRACK${nn}.LB_`));
const mask = decodeIFF(rd(`MASKS/TRACK${nn}M.LB_`));
const da = rd(`DATA/TRACK${nn}.DA_`);
const base = indexedToRGBA(bg.pixels, bg.palette);
const hue = (v) => { // distinct colour per value
  const h = (v * 0.61803398875) % 1, s = 0.9, l = 0.55;
  const f = (n) => { const k = (n + h * 12) % 12; const a = s * Math.min(l, 1 - l); return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return [f(0), f(8), f(4)];
};
function layerPNG(name, get, alpha = 0.6, skip = () => false, col = hue) {
  const img = new Uint8ClampedArray(base);
  for (let y = 0; y < 480; y++) for (let x = 0; x < 640; x++) {
    const v = get(x, y); if (skip(v)) continue;
    const c = col(v), i = (y * 640 + x) * 4;
    for (let k = 0; k < 3; k++) img[i + k] = img[i + k] * (1 - alpha) + c[k] * alpha;
  }
  writePNG(path.join(out, `T${nn}_${name}.png`), 640, 480, img);
}
const PAL = [[230,25,75],[60,180,75],[255,225,25],[0,130,200],[245,130,48],[145,30,180],[70,240,240],[240,50,230],[210,245,60],[250,190,212],[0,128,128],[220,190,255],[170,110,40],[255,250,200],[128,0,0],[170,255,195],[128,128,0],[255,215,180],[0,0,128],[128,128,128],[255,255,255],[0,0,0]];
for (let L = 0; L < 5; L++) {
  const vals = [...new Set(da.subarray(L * 19200, (L + 1) * 19200))].sort((a, b) => a - b);
  if (vals.length === 1) continue;
  const only = process.argv.find((a) => a.startsWith('--only='));
  const keep = only ? new Set(only.slice(7).split(',').map(Number)) : null;
  const saveHue = hue;
  layerPNG(`L${L}`, (x, y) => da[L * 19200 + (y >> 2) * 160 + (x >> 2)], 0.65, (v) => (keep && !keep.has(v)) || (process.argv.includes('--skip0') && v === 0), (v) => PAL[vals.indexOf(v) % PAL.length]);
  console.log('L' + L, vals.map((v, i) => `${v.toString(16)}=${PAL[i % PAL.length]}`).join('  '));
}
{ const mv = [...new Set(mask.pixels)].sort((a, b) => a - b); console.log('mask', mv.map((v, i) => `${v}=${PAL[i]}`).join('  ')); layerPNG('mask', (x, y) => mask.pixels[y * 640 + x], 0.55, () => false, (v) => PAL[mv.indexOf(v)]); }
// paths
const img = new Uint8ClampedArray(base);
const dot = (x, y, c, r = 2) => { for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= 640 || Y >= 480) continue; const i = (Y * 640 + X) * 4; img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2]; } };
const line = (x0, y0, x1, y1, c) => { const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) || 1; for (let s = 0; s <= n; s++) dot(Math.round(x0 + (x1 - x0) * s / n), Math.round(y0 + (y1 - y0) * s / n), c, 0); };
for (let p = 0; p < 8; p++) {
  const d = rd(`PATHS/P_${nn}_0${p}.BI_`); const dv = new DataView(d.buffer, d.byteOffset, d.length);
  const c = hue(p * 3 + 1); let prev = null;
  for (let o = 0; o + 8 <= d.length; o += 8) {
    const x = dv.getInt16(o, true), y = dv.getInt16(o + 2, true), a = dv.getInt16(o + 4, true), b = dv.getInt16(o + 6, true);
    if (x < 0) break;
    if (prev) line(prev[0], prev[1], x, y, c);
    dot(x, y, c, o === 0 ? 4 : 1); prev = [x, y];
  }
}
writePNG(path.join(out, `T${nn}_paths.png`), 640, 480, img);
