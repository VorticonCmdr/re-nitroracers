// Histogram of mask values for every MASKS/TRACKnnM.LB_ (decoded from original files)
import fs from 'node:fs';
import { decompress } from '../../src/formats/lz.js';
import { decodeIFF } from '../../src/formats/iff.js';
for (let t = 1; t <= 30; t++) {
  const nn = String(t).padStart(2, '0');
  const im = decodeIFF(decompress(new Uint8Array(fs.readFileSync(`game/NITRO/MASKS/TRACK${nn}M.LB_`))));
  const h = {}; for (const v of im.pixels) h[v] = (h[v] || 0) + 1;
  console.log(nn, im.format, JSON.stringify(h));
}
