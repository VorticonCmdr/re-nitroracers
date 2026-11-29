// montage.mjs out.png scale cols file1.png ... : naive PNG montage via re-decoding with our decoders is overkill; use sips? We decode LB_ directly instead.
// Usage: node tools/tracks/montage.mjs out.png scale cols DIR/NAME.LB_ ...   (paths relative to game/NITRO)
import fs from 'node:fs';
import { decompress } from '../../src/formats/lz.js';
import { decodeIFF } from '../../src/formats/iff.js';
import { indexedToRGBA } from '../../src/formats/image.js';
import { writePNG } from './png.mjs';
const [out, scaleS, colsS, ...files] = process.argv.slice(2);
const s = +scaleS, cols = +colsS;
const imgs = files.map((f) => decodeIFF(decompress(new Uint8Array(fs.readFileSync('game/NITRO/' + f)))));
const tw = Math.floor(640 / s), th = Math.floor(480 / s);
const rows = Math.ceil(imgs.length / cols);
const W = tw * cols, H = th * rows, buf = new Uint8ClampedArray(W * H * 4);
imgs.forEach((im, k) => {
  const rgba = indexedToRGBA(im.pixels, im.palette);
  const ox = (k % cols) * tw, oy = Math.floor(k / cols) * th;
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    const si = ((y * s) * im.width + x * s) * 4, di = ((oy + y) * W + ox + x) * 4;
    buf[di] = rgba[si]; buf[di + 1] = rgba[si + 1]; buf[di + 2] = rgba[si + 2]; buf[di + 3] = 255;
  }
});
writePNG(out, W, H, buf);
