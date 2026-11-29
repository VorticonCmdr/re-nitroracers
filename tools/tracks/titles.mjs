// Stack the title strip (top N rows (default 34), x 0..639 at half width) of PICTURES/PREnn.LB_ for reading track names.
import fs from 'node:fs';
import { decompress } from '../../src/formats/lz.js';
import { decodeIFF } from '../../src/formats/iff.js';
import { indexedToRGBA } from '../../src/formats/image.js';
import { writePNG } from './png.mjs';
const [a, b] = [+(process.argv[2] || 1), +(process.argv[3] || 15)];
const H = +(process.argv[4] || 34), W = 640, n = b - a + 1, buf = new Uint8ClampedArray(W * H * n * 4);
for (let t = a; t <= b; t++) {
  const im = decodeIFF(decompress(new Uint8Array(fs.readFileSync(`game/NITRO/PICTURES/PRE${String(t).padStart(2, '0')}.LB_`))));
  const rgba = indexedToRGBA(im.pixels, im.palette);
  buf.set(rgba.subarray(0, W * H * 4), (t - a) * W * H * 4);
}
writePNG(`extracted/png/titles_${a}_${b}.png`, W, H * n, buf);
