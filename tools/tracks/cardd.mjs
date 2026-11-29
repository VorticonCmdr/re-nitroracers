// Render selected SPRITES/CARDD.SP_ frames side by side with a track palette (identification aid).
// Usage: node tools/tracks/cardd.mjs <track> <frame> [frame...]   -> extracted/png/cardd.png
import fs from 'node:fs';
import { decompress } from '../../src/formats/lz.js';
import { decodeIFF } from '../../src/formats/iff.js';
import { parseFrameTable } from '../../src/formats/detect.js';
import { indexedToRGBA } from '../../src/formats/image.js';
import { writePNG } from './png.mjs';
const [t, ...fs_] = process.argv.slice(2); const id = String(t).padStart(2, '0');
const pal = decodeIFF(decompress(new Uint8Array(fs.readFileSync(`game/NITRO/TRACKS/TRACK${id}.LB_`)))).palette;
const file = process.env.SPR || 'SPRITES/CARDD.SP_';
const sp = decompress(new Uint8Array(fs.readFileSync(`game/NITRO/${file}`)));
const fr = parseFrameTable(sp); console.log(file, fr.length, 'frames');
const sel = fs_.map(Number).map((i) => fr[i]);
const W = sel.reduce((a, f) => a + f.w + 4, 0), H = Math.max(...sel.map((f) => f.h));
const S = 3, buf = new Uint8ClampedArray(W * S * H * S * 4).fill(60);
let ox = 0;
for (const f of sel) {
  const rgba = indexedToRGBA(sp.subarray(f.offset + 8, f.offset + 8 + f.w * f.h), pal, { transparentIndex: 0 });
  for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) { const s = (y * f.w + x) * 4; if (!rgba[s + 3]) continue; for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) { const d = (((y * S + dy) * W * S) + (ox + x) * S + dx) * 4; buf.set(rgba.subarray(s, s + 4), d); } }
  ox += f.w + 4;
}
writePNG('extracted/png/cardd.png', W * S, H * S, buf);
